import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database, DriftRow, JobRow, RemediationRow, RepoRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import {
  beginRemediation,
  getInvestigationForDriftForUser,
  markRemediationVerifying,
  nowIso,
  updateJobPayloadAndMessage,
} from '../db.ts';
import { ensureWorkspace, gitHead, installationToken } from '../workspaces.ts';
import { buildRunnerJob, dispatchRunnerJobEndpoint, dispatchRunnerJobGithub } from '../../runner/dispatch.ts';
import { parseRunnerJob } from '../../runner/protocol.ts';
import type { RunnerJob } from '../../runner/protocol.ts';
import { baselineForEvent } from './remediate.ts';
import { evidenceBody, parseChangeEvent, parseImpacts, parseJsonArray, parseJsonRecord } from './shared.ts';
import { syncArtifactsDir } from './sync.ts';

export interface RunnerDispatchDeps {
  db: Database;
  config: WebConfig;
  agentCmd?: string | null;
}

export interface RunnerDispatchResult {
  remediationId: string;
  status: RemediationRow['status'];
  jobId: string;
  dispatched: true;
  via: 'endpoint' | 'github';
}

function maxRoundsFor(repo: RepoRow): number {
  return repo.max_rounds !== null && repo.max_rounds > 0 ? Math.min(10, Math.floor(repo.max_rounds)) : 2;
}

/**
 * Builds the runner job from server-owned evidence, records a `verifying`
 * remediation row, stores the signed job on the dispatch job row, and sends
 * it to the configured runner. The server never executes customer code here.
 */
export async function dispatchRunnerForDrift(
  deps: RunnerDispatchDeps,
  drift: DriftRow,
  repo: RepoRow,
  dispatchJob: JobRow,
  report: (progress: number, message: string) => void | Promise<void>,
): Promise<RunnerDispatchResult> {
  const { db, config } = deps;
  const agentCmd = deps.agentCmd ?? repo.agent_cmd ?? config.agentCmd;
  if (!config.runnerUrl && !config.runnerGithubRepo) {
    throw new Error('no runner is configured (set INIFORE_RUNNER_URL or INIFORE_RUNNER_GITHUB_REPO)');
  }
  const event = parseChangeEvent(drift.payload);
  if (!event) throw new Error('stored drift event is malformed');
  const investigationRow = await getInvestigationForDriftForUser(db, drift.id, drift.user_id);
  if (!investigationRow) throw new Error('investigation has not run');
  if (investigationRow.classification !== 'affected') {
    throw new Error(`refusing remediation: classification is ${investigationRow.classification ?? 'unknown'}`);
  }
  if (!agentCmd) throw new Error('no remediation agent configured (INIFORE_AGENT_CMD)');
  if (!event.before) throw new Error('event has no before snapshot; compliance baseline is unavailable');
  const body = await evidenceBody(db, repo.id, event.sourceId, event.before.hash);
  if (!body) throw new Error('the pre-change evidence body is missing; cannot establish a baseline for proof');
  const impacts = parseImpacts(drift.impacts);
  const decision = parseJsonRecord(investigationRow.decision);
  const decisionFiles = Array.isArray(decision?.impactedFiles) ? decision.impactedFiles.filter((v): v is string => typeof v === 'string') : [];
  const verifiedRows = parseJsonArray(investigationRow.verified_locations);
  const verifiedFiles = verifiedRows.map((v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>).path : null)).filter((v): v is string => typeof v === 'string');
  const hintedFiles = [...new Set([...decisionFiles, ...verifiedFiles])];
  if (impacts.length === 0 && hintedFiles.length === 0) {
    throw new Error('no impacted call sites were matched and investigation produced no localized files; refusing speculative remediation');
  }

  await report(10, 'reading captured contracts for the runner');
  let contracts: string;
  try {
    contracts = await readFile(join(syncArtifactsDir(config, repo.id), 'contracts.json'), 'utf8');
  } catch {
    throw new Error('captured contracts are missing; run a sync before remediation');
  }

  await report(25, 'pinning the repository revision for the runner');
  const workspace = await ensureWorkspace(db, config, repo, false);
  const head = await gitHead(workspace);
  const base = head;
  const now = nowIso();
  const runMeta = {
    mode: 'runner',
    jobId: dispatchJob.id,
    base,
    workspace,
    agentCmd,
    testCmd: repo.test_cmd ?? config.testCmd,
    maxRounds: maxRoundsFor(repo),
    startedAt: now,
  };
  const { id: remediationId } = await beginRemediation(db, {
    driftId: drift.id,
    investigationId: investigationRow.id,
    repoId: repo.id,
    userId: repo.user_id,
    startedAt: now,
    agentCmd,
    runMeta: JSON.stringify(runMeta),
  });

  const job = buildRunnerJob({
    jobId: dispatchJob.id,
    secret: config.secret,
    callbackUrl: `${config.publicUrl}/api/runner/callback`,
    repo: {
      cloneUrl: repo.source === 'github' ? `https://github.com/${repo.owner}/${repo.name}.git` : null,
      localPath: repo.source === 'local' ? repo.workspace : null,
      owner: repo.owner,
      name: repo.name,
      defaultBranch: repo.default_branch ?? 'main',
    },
    task: {
      agentCmd,
      testCmd: repo.test_cmd ?? config.testCmd,
      maxRounds: maxRoundsFor(repo),
      commit: head,
      base,
      watch: [{ id: event.sourceId, url: event.after.url, kind: event.sourceKind }],
      baseline: JSON.stringify(baselineForEvent(event, body)),
      contracts,
      createPr: true,
      trustAgentProof: config.trustAgentProof,
      proofMode: config.proofMode,
      investigation: {
        classification: investigationRow.classification ?? 'affected',
        confidence: investigationRow.confidence ?? 'low',
        summary: investigationRow.summary ?? 'Investigation marked this change as affected.',
        impactedFiles: hintedFiles,
        citations: Array.isArray(decision?.citations) ? decision.citations.filter((v): v is string => typeof v === 'string') : event.citations,
      },
      event: {
        provider: event.provider,
        sourceId: event.sourceId,
        sourceKind: event.sourceKind,
        summary: event.summary,
        detectedAt: event.detectedAt,
        citations: event.citations,
        drift: event.drift.map((d) => ({ kind: d.kind, category: d.category, path: d.path, before: d.before, after: d.after, detail: d.detail })),
      },
    },
  });

  const payload = {
    driftId: drift.id,
    remediationId,
    expiresAt: job.expiresAt,
    runnerJob: job,
  };
  await updateJobPayloadAndMessage(db, dispatchJob.id, JSON.stringify(payload), 'dispatching to runner');

  await report(50, 'dispatching the job to an ephemeral runner');
  let via: 'endpoint' | 'github';
  if (config.runnerUrl) {
    const response = await dispatchRunnerJobEndpoint({ job, url: config.runnerUrl });
    if (!response.ok) throw new Error(`runner endpoint rejected the job (${response.status}): ${response.body.slice(0, 300)}`);
    via = 'endpoint';
  } else {
    if (repo.source !== 'github' || !repo.installation_id) {
      throw new Error('GitHub runner dispatch requires a GitHub-connected repository');
    }
    const token = await installationToken(db, config, repo.installation_id);
    const jobUrl = `${config.publicUrl}/api/runner/jobs/${job.jobId}`;
    const response = await dispatchRunnerJobGithub({
      job,
      jobUrl,
      owner: repo.owner,
      repo: repo.name,
      token,
    });
    if (!response.ok) throw new Error(`GitHub rejected the repository dispatch (${response.status}): ${response.body.slice(0, 300)}`);
    via = 'github';
  }

  await markRemediationVerifying(
    db,
    remediationId,
    JSON.stringify({ ...runMeta, runner: { jobId: job.jobId, via, dispatchedAt: nowIso(), expiresAt: job.expiresAt } }),
  );
  await report(100, 'runner accepted the job; waiting for the signed callback');

  return { remediationId, status: 'verifying', jobId: job.jobId, dispatched: true, via };
}

export function parseGithubRepo(value: string): { owner: string; name: string } | null {
  const parts = value.trim().split('/');
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!owner || !name || !/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name)) return null;
  return { owner, name };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the stored RunnerJob for the fetch route. */
export function runnerJobFromRow(job: JobRow): { job: RunnerJob; expiresAt: string; remediationId: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(job.payload); } catch { return null; }
  if (!isRecord(parsed)) return null;
  const expiresAt = parsed.expiresAt;
  const remediationId = parsed.remediationId;
  if (typeof expiresAt !== 'string' || typeof remediationId !== 'string') return null;
  const runnerJob = parseRunnerJob(parsed.runnerJob);
  if (!runnerJob) return null;
  return { job: runnerJob, expiresAt, remediationId };
}
