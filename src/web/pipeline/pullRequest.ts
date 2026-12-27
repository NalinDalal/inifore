import type { Database, DriftRow, PullRequestRow, RemediationRow, RepoRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { newId, nowIso } from '../db.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { capturePatch, git } from '../workspaces.ts';
import { writeFile } from 'node:fs/promises';
import type { RemediationReport } from '../../agent/loop.ts';
import { branchFor, composePullRequestBody, fetchPullState, openDraftPullRequest } from '../github.ts';
import { installationToken, ensureWorkspace, readWorkspaceFile } from '../workspaces.ts';
import { endpointOf, isRecord, parseChangeEvent, parseJsonRecord } from './shared.ts';

export interface CreatePrDeps {
  db: Database;
  config: WebConfig;
}

export interface CreatePrResult {
  pullRequestId: string;
  url: string;
  number: number;
  branch: string;
}

function parseReport(text: string | null): RemediationReport | null {
  const raw = parseJsonRecord(text);
  if (!raw || typeof raw.proven !== 'boolean' || !Array.isArray(raw.changedFiles)) return null;
  const changedFiles = raw.changedFiles.filter((file): file is string => typeof file === 'string');
  const unverified = Array.isArray(raw.unverified) ? raw.unverified.filter((item): item is string => typeof item === 'string') : [];
  const integrity = isRecord(raw.integrity) ? raw.integrity : null;
  const proof = isRecord(raw.proof) ? raw.proof : null;
  const gates: { name: 'red' | 'green' | 'conformance'; passed: boolean; detail: string }[] = [];
  if (proof && Array.isArray(proof.gates)) {
    for (const gate of proof.gates) {
      if (!isRecord(gate)) continue;
      const name = gate.name;
      if ((name === 'red' || name === 'green' || name === 'conformance')
        && typeof gate.passed === 'boolean' && typeof gate.detail === 'string') {
        gates.push({ name, passed: gate.passed, detail: gate.detail });
      }
    }
  }
  const agentProofRaw = isRecord(raw.agentProof) ? raw.agentProof : null;
  const stopReason = raw.stopReason === 'proven' || raw.stopReason === 'max_rounds' || raw.stopReason === 'gates_failed' || raw.stopReason === 'no_changes' || raw.stopReason === 'unsafe_attested' ? raw.stopReason : (raw.proven ? 'proven' : 'gates_failed');
  return {
    proven: raw.proven,
    attested: raw.attested === true || (agentProofRaw?.claimed === true && agentProofRaw?.passed === true),
    needsHumanReview: raw.needsHumanReview === true || raw.proven !== true,
    stopReason,
    rounds: [],
    changedFiles,
    integrity: {
      preserved: integrity !== null && integrity.preserved === true,
      missingTitles: integrity !== null && Array.isArray(integrity.missingTitles)
        ? integrity.missingTitles.filter((item): item is string => typeof item === 'string')
        : [],
      addedTitles: integrity !== null && Array.isArray(integrity.addedTitles)
        ? integrity.addedTitles.filter((item): item is string => typeof item === 'string')
        : [],
    },
    proof: proof ? { proven: proof.proven === true, gates } : null,
    unverified,
    agentProof: agentProofRaw ? {
      claimed: agentProofRaw.claimed === true,
      passed: agentProofRaw.passed === true,
      testCommand: typeof agentProofRaw.testCommand === 'string' ? agentProofRaw.testCommand : null,
      notes: Array.isArray(agentProofRaw.notes) ? agentProofRaw.notes.filter((i): i is string => typeof i === 'string') : [],
      commands: Array.isArray(agentProofRaw.commands) ? agentProofRaw.commands.filter((i): i is string => typeof i === 'string') : [],
    } : null,
    proofMode: raw.proofMode === 'agent_driven' || raw.proofMode === 'agent_attested_unsafe' ? raw.proofMode : 'deterministic',
  };
}

/**
 * Opens a draft PR from the verified working tree. Refuses unless remediation
 * is proven and the report is present; never merges.
 */
export async function createPullRequestForDrift(
  deps: CreatePrDeps,
  drift: DriftRow,
  repo: RepoRow,
  remediation: RemediationRow,
  report: (progress: number, message: string) => void,
): Promise<CreatePrResult> {
  const { db, config } = deps;
  if (remediation.status === 'not_proven') throw new Error('refusing to open a PR: remediation is not proven');
  if (remediation.status === 'verifying') throw new Error('refusing to open a PR: remediation is still verifying proof gates');
  const remediationReport = parseReport(remediation.report);
  if (!remediationReport || !remediationReport.proven) throw new Error('refusing to open a PR: verified report is missing');
  if (repo.source !== 'github') throw new Error('this repository is connected locally; connect GitHub to open a pull request');
  if (!repo.installation_id) throw new Error('GitHub installation is missing for this repository');
  const event = parseChangeEvent(drift.payload);
  if (!event) throw new Error('stored drift event is malformed');

  report(15, 'refreshing the repository workspace');
  const workspace = await ensureWorkspace(db, config, repo, false);
  const changed = remediationReport.changedFiles.filter((file) => !file.startsWith('.driftlock/'));
  // If the workspace doesn't contain the proven changes (e.g. runner executed remotely),
  // apply the stored verified patch locally so we can open a PR from the control plane.
  let missing = false;
  for (const path of changed) {
    const content = await readWorkspaceFile(workspace, path);
    if (content === null) {
      // could be a deletion; only treat as missing when file existed in manifest as non-deleted
      missing = true;
      break;
    }
  }
  if (missing && remediation.diff) {
    const patchPath = join(workspace, '.driftlock', 'proven.patch');
    await writeFile(patchPath, remediation.diff, 'utf8');
    try {
      await git(workspace, ['apply', '--whitespace=nowarn', patchPath]);
    } catch (error) {
      throw new Error(`cannot apply verified patch to workspace for PR creation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const files: { path: string; content: string }[] = [];
  for (const path of changed) {
    const content = await readWorkspaceFile(workspace, path);
    if (content === null) {
      // If the verified change deleted the file, skip uploading content; PR creation path
      // currently supports content updates only. Keep a clear error.
      throw new Error(`changed file is missing from the workspace: ${path}`);
    }
    files.push({ path, content });
  }
  if (files.length === 0) throw new Error('no changed source files to put in a pull request');

  // Patch integrity: the exact verified patch must match current workspace
  const runMeta = (() => { try { return JSON.parse(String((remediation as any).run_meta ?? '{}')); } catch { return null; } })() as any;
  const expectedDigest = typeof runMeta?.patchDigest === 'string' ? runMeta.patchDigest : null;
  const manifest = runMeta?.patchManifest ?? null;
  if (expectedDigest) {
    const changed = remediationReport.changedFiles.filter((f) => !f.startsWith('.driftlock/'));
    const currentPatch = await capturePatch(workspace, changed);
    const actualDigest = createHash('sha256').update(currentPatch).digest('hex');
    let mismatch: string | null = actualDigest !== expectedDigest ? 'patch digest mismatch' : null;
    if (!mismatch && manifest && Array.isArray(manifest.changedFiles)) {
      const expectedFiles = [...manifest.changedFiles].sort().join('|');
      const actualFiles = [...changed].sort().join('|');
      if (expectedFiles !== actualFiles) mismatch = 'changed file set mismatch';
      const hashes = (manifest.fileHashes && typeof manifest.fileHashes === 'object') ? manifest.fileHashes as Record<string, string> : {};
      for (const f of changed) {
        try {
          const buf = readFileSync(join(workspace, f));
          const h = createHash('sha256').update(buf).digest('hex');
          if (hashes[f] && hashes[f] !== h) { mismatch = `file content changed after verification: ${f}`; break; }
        } catch {
          if (hashes[f] && hashes[f] !== 'deleted-or-missing') { mismatch = `verified file missing: ${f}`; break; }
        }
      }
    }
    if (mismatch) {
      db.prepare(`UPDATE remediations SET status = 'not_proven', error = ? WHERE id = ?`).run(`Patch integrity invalidated before PR: ${mismatch}`, remediation.id);
      throw new Error(`refusing to open a PR: verified patch integrity check failed (${mismatch}); re-run remediation`);
    }
  }

  report(35, 'requesting a repository-scoped GitHub token');
  const token = await installationToken(db, config, repo.installation_id);
  const endpoint = endpointOf(event.drift[0]?.path ?? event.summary);
  const investigation = db.prepare('SELECT decision_json FROM investigations WHERE drift_id = ? ORDER BY created_at DESC LIMIT 1').get(drift.id) as { decision_json?: string } | undefined;
  let impactLines: string[] = [];
  if (investigation?.decision_json) {
    try {
      const dec = JSON.parse(investigation.decision_json) as { impactedFiles?: unknown; citations?: unknown; summary?: unknown; classification?: unknown; confidence?: unknown };
      const files = Array.isArray(dec.impactedFiles) ? dec.impactedFiles.filter((v): v is string => typeof v === 'string') : [];
      const cites = Array.isArray(dec.citations) ? dec.citations.filter((v): v is string => typeof v === 'string') : [];
      impactLines = [...files.map((f) => `Impacted: \`${f}\``), ...cites.map((c) => `Evidence: \`${c}\``)];
      if (typeof dec.summary === 'string' && dec.summary) impactLines.unshift(`Investigation: ${dec.summary} (${String(dec.classification ?? 'unknown')}, ${String(dec.confidence ?? 'unknown')} confidence)`);
    } catch { /* ignore */ }
  }
  if (impactLines.length === 0) {
    impactLines = changed.map((f) => `Changed/affected file: \`${f}\``);
  }
  const { title, body } = composePullRequestBody(remediationReport, {
    provider: event.provider,
    endpoint,
    summary: event.summary,
    repoName: repo.full_name,
    drift: event.drift.map((d) => ({ kind: d.kind, category: d.category, path: d.path, before: d.before, after: d.after, detail: d.detail })),
    impacts: impactLines,
  });
  const branch = `${branchFor(remediation.id, event.provider)}-${Date.now().toString(36).slice(-4)}`;
  const existing = db.prepare('SELECT * FROM pull_requests WHERE remediation_id = ?').get(remediation.id);
  const pullRequestId = existing ? String(existing.id) : newId('pr');
  if (!existing) {
    db.prepare(`
      INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, branch, title, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'creating', ?, ?, ?, ?)
    `).run(pullRequestId, remediation.id, repo.id, repo.user_id, branch, title, nowIso(), nowIso());
  } else {
    db.prepare("UPDATE pull_requests SET status = 'creating', branch = ?, title = ?, error = NULL, updated_at = ? WHERE id = ?")
      .run(branch, title, nowIso(), pullRequestId);
  }

  try {
    report(60, 'creating a draft pull request on GitHub');
    const created = await openDraftPullRequest({
      token,
      owner: repo.owner,
      repo: repo.name,
      baseBranch: repo.default_branch ?? 'main',
      branch,
      title,
      body,
      files,
    });
    db.prepare("UPDATE pull_requests SET status = 'created', url = ?, number = ?, state = 'open', updated_at = ? WHERE id = ?")
      .run(created.url, created.number, nowIso(), pullRequestId);
    return { pullRequestId, url: created.url, number: created.number, branch };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare("UPDATE pull_requests SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
      .run(message.slice(0, 2000), nowIso(), pullRequestId);
    throw error;
  }
}

export async function refreshPullRequestState(
  deps: CreatePrDeps,
  pullRequest: PullRequestRow,
  repo: RepoRow,
): Promise<{ state: string }> {
  const { db, config } = deps;
  if (repo.source !== 'github' || !repo.installation_id) throw new Error('not a GitHub repository');
  if (!pullRequest.number) throw new Error('pull request number is missing');
  const token = await installationToken(db, config, repo.installation_id);
  const state = await fetchPullState(token, repo.owner, repo.name, pullRequest.number);
  db.prepare('UPDATE pull_requests SET state = ?, url = ?, updated_at = ? WHERE id = ?')
    .run(state.state, state.url, nowIso(), pullRequest.id);
  return { state: state.state };
}
