import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database, DriftRow, RemediationRow, RepoRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import {
  beginRemediation,
  completeRemediation,
  failRemediation,
  getInvestigationForDrift,
  nowIso,
  setRemediationRunContext,
} from '../db.ts';
import { createHash } from 'node:crypto';
import { runFix } from '../../agent/fixRun.ts';
import type { FixArgs } from '../../agent/fixRun.ts';
import { OpenAIModelAdapter } from '../../agent/model/openai.ts';
import { serializeBaseline } from '../../observer/baseline.ts';
import type { Baseline } from '../../observer/types.ts';
import type { ResolvedAi } from '../ai/types.ts';
import { capturePatch, gitHead, resetWorkspaceForRemediation } from '../workspaces.ts';
import { evidenceBody, parseChangeEvent, parseImpacts, parseJsonArray, parseJsonRecord } from './shared.ts';
import { syncArtifactsDir } from './sync.ts';
import { appendRemediationEvent } from './events.ts';

export interface RemediateDeps {
  db: Database;
  config: WebConfig;
  /** Per-account override; falls back to the server environment. */
  agentCmd?: string | null;
  /** Hosted BYOK/managed AI resolved server-side; takes precedence over agentCmd. */
  ai?: ResolvedAi | null;
}

export interface RemediateResult {
  remediationId: string;
  status: RemediationRow['status'];
  proven: boolean;
  needsHumanReview: boolean;
  stopReason: string;
  changedFiles: string[];
  gates: number;
}

/**
 * Builds a baseline containing the pre-change evidence for this event, so the
 * existing remediation harness re-derives the same impact instead of trusting
 * a stored claim.
 */
export function baselineForEvent(
  event: NonNullable<ReturnType<typeof parseChangeEvent>>,
  body: string,
): Baseline {
  return {
    version: 1,
    updatedAt: nowIso(),
    sources: {
      [event.sourceId]: {
        url: event.before?.url ?? event.after.url,
        kind: event.sourceKind,
        etag: null,
        hash: event.before?.hash ?? '',
        body,
        fetchedAt: event.before?.fetchedAt ?? nowIso(),
      },
    },
  };
}

export async function remediateDrift(
  deps: RemediateDeps,
  drift: DriftRow,
  repo: RepoRow,
  report: (progress: number, message: string) => void | Promise<void>,
): Promise<RemediateResult> {
  const { db, config } = deps;
  const ai = deps.ai ?? null;
  const agentCmd = ai ? null : (deps.agentCmd ?? repo.agent_cmd ?? config.agentCmd);
  const modelName = process.env['OPENAI_MODEL'] ?? process.env['INIFORE_MODEL'] ?? process.env['DRIFTLOCK_MODEL'] ?? null;
  const hasModelKey = Boolean(process.env['OPENAI_API_KEY']?.trim());
  const useModel = !agentCmd && hasModelKey && Boolean(modelName);
  if (!agentCmd && !useModel && !ai) {
    throw new Error('no remediation agent configured (set INIFORE_AGENT_CMD, or OPENAI_API_KEY + OPENAI_MODEL for real-model remediation)');
  }
  const event = parseChangeEvent(drift.payload);
  if (!event) throw new Error('stored drift event is malformed');
  const investigation = await getInvestigationForDrift(db, drift.id);
  if (!investigation) throw new Error('investigation has not run');
  if (investigation.classification !== 'affected') {
    throw new Error(`refusing remediation: classification is ${investigation.classification ?? 'unknown'}`);
  }
  const before = event.before;
  if (!before) throw new Error('event has no before snapshot; compliance baseline is unavailable');
  const body = await evidenceBody(db, repo.id, event.sourceId, before.hash);
  if (!body) throw new Error('the pre-change evidence body is missing; cannot establish a baseline for proof');
  const impacts = parseImpacts(drift.impacts);
  const decision = parseJsonRecord(investigation.decision);
  const decisionFiles = Array.isArray(decision?.impactedFiles)
    ? decision.impactedFiles.filter((v): v is string => typeof v === 'string')
    : [];
  const verifiedRows = parseJsonArray(investigation.verified_locations);
  const verifiedFiles = verifiedRows
    .map((v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>).path : null))
    .filter((v): v is string => typeof v === 'string');
  const hintedFiles = [...new Set([...decisionFiles, ...verifiedFiles])];
  if (impacts.length === 0 && hintedFiles.length === 0) {
    throw new Error('no impacted call sites were matched and investigation produced no localized files; refusing speculative remediation');
  }

  const { id: remediationId } = await beginRemediation(db, {
    driftId: drift.id,
    investigationId: investigation.id,
    repoId: repo.id,
    userId: repo.user_id,
  });

  await report(10, 'preparing a server-side workspace');
  const { workspace, dirty } = await resetWorkspaceForRemediation(db, config, repo);
  if (dirty.length > 0) {
    const preview = dirty.slice(0, 5).join('; ');
    throw new Error(`the workspace has uncommitted changes (${preview}); commit or stash them before remediation so the proof starts from a known revision`);
  }
  const base = await gitHead(workspace);
  const dir = join(config.dataDir, 'runs', repo.id, drift.id);
  const remediationDir = join(dir, 'remediation');
  await mkdir(remediationDir, { recursive: true });
  const baselinePath = join(remediationDir, 'baseline.json');
  await writeFile(baselinePath, serializeBaseline(baselineForEvent(event, body)), 'utf8');

  const timeoutMs = repo.agent_timeout_ms !== null && repo.agent_timeout_ms > 0
    ? repo.agent_timeout_ms
    : config.agentTimeoutMs;
  const maxRounds = repo.max_rounds !== null && repo.max_rounds > 0
    ? Math.min(10, Math.floor(repo.max_rounds))
    : 2;
  const args: FixArgs = {
    repo: workspace,
    watch: [{ id: event.sourceId, url: event.after.url, kind: event.sourceKind }],
    baselinePath,
    contractsPath: join(syncArtifactsDir(config, repo.id), 'contracts.json'),
    outDir: remediationDir,
    update: false,
    quiet: true,
    watchOnly: true,
    agent: agentCmd ?? null,
    base,
    test: repo.test_cmd ?? config.testCmd,
    maxRounds,
    allowDirty: true,
    prepareOnly: false,
    timeoutMs,
    trustAgentProof: config.trustAgentProof,
    proofMode: config.proofMode,
    event,
    investigation: {
      classification: investigation.classification ?? 'affected',
      confidence: investigation.confidence ?? 'low',
      summary: investigation.summary ?? 'Investigation marked this change as affected.',
      impactedFiles: hintedFiles,
      citations: Array.isArray(decision?.citations) ? decision.citations.filter((v): v is string => typeof v === 'string') : event.citations,
    },
    ...(ai ? { model: { adapter: ai.adapter, model: ai.model } }
      : (useModel && modelName ? { model: { adapter: new OpenAIModelAdapter(), model: modelName } } : {})),
  };

  await report(25, 'agent is preparing the fix');
  const started = Date.now();
  const runId = remediationId + ':' + String(started);
  let seq = 0;
  const ev = async (eventType: string, actor: 'inifore'|'agent'|'proof'|'github'|'system', status: string, metadata: Record<string, unknown> = {}, extra: Partial<{command:string;exitCode:number|null;durationMs:number|null;filePaths:string[]}> = {}): Promise<void> => {
    seq += 1;
    try {
      await appendRemediationEvent(db, { remediationId, runId, seq, eventType, actor, status, metadata, command: extra.command ?? null, exitCode: extra.exitCode ?? null, durationMs: extra.durationMs ?? null, filePaths: extra.filePaths ?? [] });
    } catch { /* never fail remediation on log write */ }
  };
  const agentLabel = ai ? `hosted:${ai.mode}:${ai.provider}:${ai.model}` : agentCmd;
  const runMeta: Record<string, unknown> = {
    agentCmd: agentLabel,
    testCmd: repo.test_cmd ?? config.testCmd,
    base,
    workspace,
    runId,
    startedAt: new Date(started).toISOString(),
    timeoutMs,
    maxRounds,
  };
  // persist agent identity before run
  await setRemediationRunContext(db, remediationId, agentLabel, JSON.stringify(runMeta));
  await ev('run.started', 'inifore', 'running', { agentCmd: agentLabel, testCmd: config.testCmd, base });
  await ev('workspace.prepared', 'inifore', 'ok', { workspace });
  await ev('agent.invoked', 'agent', 'running', { agentCmd: agentLabel, maxRounds, timeoutMs });
  args.onCommand = async (cmdEv) => {
    if (cmdEv.type === 'command.started') {
      await ev('command.started', 'agent', 'running', { command: cmdEv.command, round: cmdEv.round ?? null }, { command: cmdEv.command });
    } else {
      await ev('command.finished', 'agent', cmdEv.exitCode === 0 ? 'ok' : 'error', {
        command: cmdEv.command,
        round: cmdEv.round ?? null,
        exitCode: cmdEv.exitCode ?? null,
        timedOut: cmdEv.timedOut === true,
        outputTail: (cmdEv.output ?? '').slice(-2000),
      }, { command: cmdEv.command, exitCode: cmdEv.exitCode ?? null, durationMs: cmdEv.durationMs ?? null });
    }
  };
  const result = await runFix(args);
  runMeta.finishedAt = new Date().toISOString();
  runMeta.durationMs = Date.now() - started;
  runMeta.exitCode = result.code;
  runMeta.reason = result.reason || null;
  runMeta.packetPath = result.packetPath;
  await ev('agent.finished', 'agent', result.code === 0 ? 'ok' : 'error', { exitCode: result.code, reason: result.reason || null }, { exitCode: result.code, durationMs: Date.now() - started });

  if (!result.report) {
    const why = result.reason.length > 0 ? `: ${result.reason}` : '';
    const msg = `remediation did not produce a verifiable report (exit ${result.code})${why}`;
    await ev('run.failed', 'inifore', 'failed', { reason: msg, exitCode: result.code });
    await failRemediation(db, remediationId, msg, JSON.stringify(runMeta), nowIso());
    throw new Error(msg);
  }
  // Scope integrity: flag changes outside impacted/test/.inifore files.
  const normalize = (file: string): string => file.replace(/^\.\//, '').replace(/:\d+$/, '');
  const allowed = new Set([
    ...impacts.map((i) => normalize(i.contract.file)),
    ...hintedFiles.map(normalize),
  ]);
  const outOfScope = result.report.changedFiles.filter((f) => {
    const n = normalize(f);
    if (n.startsWith('.inifore/')) return false;
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(n) || /_test\.\w+$/.test(n) || n.includes('__tests__/') || n.includes('/test/') || n.startsWith('test/')) return false;
    return allowed.size > 0 ? !allowed.has(n) : false;
  });
  runMeta.outOfScopeFiles = outOfScope;
  runMeta.agentLocalizedOnly = impacts.length === 0;
  if (outOfScope.length > 0) {
    result.report.proven = false;
    result.report.unverified = [...result.report.unverified, `Out-of-scope files changed: ${outOfScope.join(', ')}`];
  }
  if (impacts.length === 0) {
    result.report.unverified = [...result.report.unverified, 'No deterministic contract-to-diff impact was matched; localization relied on agent investigation and the red/green proof gates.'];
  }
  runMeta.changedFiles = result.report.changedFiles;

  await report(85, 'capturing the proposed diff');
  const changed = result.report.changedFiles.filter((file) => !file.startsWith('.inifore/'));
  const patch = await capturePatch(workspace, changed);
  const patchDigest = createHash('sha256').update(patch).digest('hex');
  // manifest covers base commit + changed files + per-file content hashes + patch
  const fileHashes: Record<string, string> = {};
  for (const f of changed) {
    try {
      const full = join(workspace, f);
      const buf = readFileSync(full);
      fileHashes[f] = createHash('sha256').update(buf).digest('hex');
    } catch {
      fileHashes[f] = 'deleted-or-missing';
    }
  }
  const manifest = { baseCommit: base, changedFiles: [...changed].sort(), fileHashes, patchDigest, patchLength: patch.length };
  runMeta.patchDigest = patchDigest;
  runMeta.baseCommit = base;
  runMeta.patchManifest = manifest;

  // State transition: if proof gates are running, mark as verifying
  // If proof passes, mark as proven; if fails, mark as not_proven
  const proofGateStatus: RemediationRow['status'] = result.report.proven ? 'proven' : 'not_proven';
  const gates = (result.report.proof?.gates ?? []).map((g:any)=>({name:g.name,passed:g.passed}));
  await ev('proof.completed', 'proof', proofGateStatus, { proven: result.report.proven, needsHumanReview: result.report.needsHumanReview === true, stopReason: result.report.stopReason, gates, changedFiles: changed, outOfScope, patchDigest }, { filePaths: changed });
  await ev('run.finished', 'inifore', proofGateStatus, { proven: result.report.proven, needsHumanReview: result.report.needsHumanReview === true, stopReason: result.report.stopReason, patchDigest });

  await completeRemediation(db, remediationId, {
    status: proofGateStatus,
    report: JSON.stringify(result.report),
    diff: patch,
    changedFiles: JSON.stringify(changed),
    runMeta: JSON.stringify(runMeta),
    finishedAt: nowIso(),
  });

  return {
    remediationId,
    status: proofGateStatus,
    proven: result.report.proven,
    needsHumanReview: result.report.needsHumanReview === true,
    stopReason: result.report.stopReason ?? (result.report.proven ? 'proven' : 'gates_failed'),
    changedFiles: changed,
    gates: result.report.proof ? result.report.proof.gates.filter((gate) => gate.passed).length : 0,
  };
}
