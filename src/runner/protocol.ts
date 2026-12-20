import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SourceKind, WatchSource } from '../observer/types.ts';
import type { RemediationReport } from '../agent/loop.ts';
import type { ProofReport } from '../agent/prove.ts';

/**
 * Contract between the control-plane server and an ephemeral runner.
 *
 * The server owns detection and triage; a runner owns the expensive, risky
 * part (checkout, agent, tests, proof). Everything on the wire is validated
 * here so neither side trusts the other's JSON.
 */
export const RUNNER_JOB_VERSION = 1;
export const RUNNER_SIGNATURE_HEADER = 'x-driftlock-signature';
export const RUNNER_JOB_HEADER = 'x-driftlock-job';
/** How long a dispatched job token stays valid. Callbacks after this are refused. */
export const RUNNER_JOB_TTL_MS = 2 * 60 * 60 * 1000;
export const RUNNER_SIGNATURE_PREFIX = 'sha256=';

export interface RunnerRepoRef {
  /** Clone URL for remote repositories. Null for a pre-checked-out runner. */
  cloneUrl: string | null;
  /** Local checkout on a self-hosted/simulated runner. Null in CI. */
  localPath: string | null;
  owner: string | null;
  name: string | null;
  defaultBranch: string;
}

export interface RunnerTask {
  agentCmd: string | null;
  testCmd: string;
  maxRounds: number;
  /** Pinned commit to check out before running. */
  commit: string | null;
  /** Base revision used by the red gate. */
  base: string | null;
  watch: WatchSource[];
  /** Serialized pre-change baseline (JSON). */
  baseline: string;
  /** Serialized call-site contracts (JSON). */
  contracts: string;
  /** Attempt to open a draft PR after proof when credentials are present. */
  createPr: boolean;
}

export interface RunnerJob {
  version: 1;
  jobId: string;
  issuedAt: string;
  expiresAt: string;
  /** Per-job HMAC key the runner uses to sign its callback. */
  jobToken: string;
  repo: RunnerRepoRef;
  task: RunnerTask;
  callback: { url: string };
}

export interface RunnerResult {
  version: 1;
  jobId: string;
  status: 'succeeded' | 'not_proven' | 'failed';
  reason: string | null;
  report: RemediationReport | null;
  branch: string | null;
  patch: string | null;
  changedFiles: string[];
  prUrl: string | null;
  startedAt: string;
  finishedAt: string;
}

// --------------------------------------------------------------- signatures

export function signWithToken(token: string, body: string): string {
  return `${RUNNER_SIGNATURE_PREFIX}${createHmac('sha256', token).update(body).digest('hex')}`;
}

export function verifyWithToken(token: string, body: string, header: string | null | undefined): boolean {
  if (typeof header !== 'string' || !header.startsWith(RUNNER_SIGNATURE_PREFIX)) return false;
  const provided = Buffer.from(header.slice(RUNNER_SIGNATURE_PREFIX.length), 'utf8');
  const expected = Buffer.from(createHmac('sha256', token).update(body).digest('hex'), 'utf8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

/**
 * Derives a per-job callback token from the server secret. The runner never
 * receives the master secret; the token is useless for any other job.
 */
export function deriveJobToken(secret: string, jobId: string): string {
  return createHmac('sha256', secret).update(`runner-job:${jobId}`).digest('hex');
}

/** Constant-time comparison for per-job tokens (fetch route). */
export function tokenMatches(expected: string, provided: string | null | undefined): boolean {
  if (typeof provided !== 'string' || provided.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isExpired(expiresAt: string, nowMs: number = Date.now()): boolean {
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at <= nowMs;
}

// ----------------------------------------------------------------- parsers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isSourceKind(value: unknown): value is SourceKind {
  return value === 'spec' || value === 'changelog' || value === 'docs' || value === 'release';
}

function parseWatchSource(value: unknown): WatchSource | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.url !== 'string' || !isSourceKind(value.kind)) return null;
  return { id: value.id, url: value.url, kind: value.kind };
}

function parseRepoRef(value: unknown): RunnerRepoRef | null {
  if (!isRecord(value)) return null;
  const cloneUrl = value.cloneUrl;
  const localPath = value.localPath;
  const owner = value.owner;
  const name = value.name;
  const defaultBranch = value.defaultBranch;
  if (cloneUrl !== null && typeof cloneUrl !== 'string') return null;
  if (localPath !== null && typeof localPath !== 'string') return null;
  if (owner !== null && typeof owner !== 'string') return null;
  if (name !== null && typeof name !== 'string') return null;
  if (typeof defaultBranch !== 'string' || defaultBranch.length === 0) return null;
  return { cloneUrl, localPath, owner, name, defaultBranch };
}

function parseTask(value: unknown): RunnerTask | null {
  if (!isRecord(value)) return null;
  const agentCmd = value.agentCmd;
  if (agentCmd !== null && typeof agentCmd !== 'string') return null;
  if (typeof value.testCmd !== 'string' || value.testCmd.length === 0) return null;
  if (typeof value.maxRounds !== 'number' || !Number.isInteger(value.maxRounds) || value.maxRounds < 1) return null;
  if (value.commit !== null && typeof value.commit !== 'string') return null;
  if (value.base !== null && typeof value.base !== 'string') return null;
  if (!Array.isArray(value.watch)) return null;
  const watch: WatchSource[] = [];
  for (const entry of value.watch) {
    const source = parseWatchSource(entry);
    if (!source) return null;
    watch.push(source);
  }
  if (typeof value.baseline !== 'string' || typeof value.contracts !== 'string') return null;
  if (typeof value.createPr !== 'boolean') return null;
  return {
    agentCmd,
    testCmd: value.testCmd,
    maxRounds: Math.min(10, value.maxRounds),
    commit: value.commit,
    base: value.base,
    watch,
    baseline: value.baseline,
    contracts: value.contracts,
    createPr: value.createPr,
  };
}

export function parseRunnerJob(value: unknown): RunnerJob | null {
  if (!isRecord(value)) return null;
  if (value.version !== RUNNER_JOB_VERSION) return null;
  if (typeof value.jobId !== 'string' || value.jobId.length === 0) return null;
  if (typeof value.issuedAt !== 'string' || typeof value.expiresAt !== 'string') return null;
  if (typeof value.jobToken !== 'string' || value.jobToken.length < 32) return null;
  const repo = parseRepoRef(value.repo);
  if (!repo) return null;
  const task = parseTask(value.task);
  if (!task) return null;
  if (!isRecord(value.callback) || typeof value.callback.url !== 'string' || value.callback.url.length === 0) return null;
  return {
    version: 1,
    jobId: value.jobId,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    jobToken: value.jobToken,
    repo,
    task,
    callback: { url: value.callback.url },
  };
}

function parseGates(value: unknown): ProofReport['gates'] {
  if (!Array.isArray(value)) return [];
  const out: ProofReport['gates'] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const name = entry.name;
    if ((name === 'red' || name === 'green' || name === 'conformance')
      && typeof entry.passed === 'boolean'
      && typeof entry.detail === 'string') {
      out.push({ name, passed: entry.passed, detail: entry.detail });
    }
  }
  return out;
}

export function parseRemediationReport(value: unknown): RemediationReport | null {
  if (!isRecord(value)) return null;
  if (typeof value.proven !== 'boolean') return null;
  if (!isStringArray(value.changedFiles)) return null;
  if (!Array.isArray(value.rounds)) return null;
  if (!isStringArray(value.unverified)) return null;
  if (!isRecord(value.integrity) || typeof value.integrity.preserved !== 'boolean') return null;
  if (!isStringArray(value.integrity.missingTitles) || !isStringArray(value.integrity.addedTitles)) return null;
  if (value.proof !== null && !isRecord(value.proof)) return null;

  const rounds: RemediationReport['rounds'] = [];
  for (const round of value.rounds) {
    if (!isRecord(round)) continue;
    if (typeof round.round !== 'number') continue;
    if (round.testExit !== null && typeof round.testExit !== 'number') continue;
    if (typeof round.note !== 'string') continue;
    rounds.push({ round: round.round, testExit: round.testExit, proof: null, note: round.note });
  }

  let proof: ProofReport | null = null;
  if (isRecord(value.proof)) {
    proof = { proven: value.proof.proven === true, gates: parseGates(value.proof.gates) };
  }

  return {
    proven: value.proven,
    rounds,
    changedFiles: value.changedFiles,
    integrity: {
      preserved: value.integrity.preserved,
      missingTitles: value.integrity.missingTitles,
      addedTitles: value.integrity.addedTitles,
    },
    proof,
    unverified: value.unverified,
  };
}

export function parseRunnerResult(value: unknown): RunnerResult | null {
  if (!isRecord(value)) return null;
  if (value.version !== RUNNER_JOB_VERSION) return null;
  if (typeof value.jobId !== 'string' || value.jobId.length === 0) return null;
  const status = value.status;
  if (status !== 'succeeded' && status !== 'not_proven' && status !== 'failed') return null;
  if (value.reason !== null && typeof value.reason !== 'string') return null;
  if (value.branch !== null && typeof value.branch !== 'string') return null;
  if (value.patch !== null && typeof value.patch !== 'string') return null;
  if (!isStringArray(value.changedFiles)) return null;
  if (value.prUrl !== null && typeof value.prUrl !== 'string') return null;
  if (typeof value.startedAt !== 'string' || typeof value.finishedAt !== 'string') return null;
  let report: RemediationReport | null = null;
  if (value.report !== null) {
    report = parseRemediationReport(value.report);
    if (!report) return null;
  }
  return {
    version: 1,
    jobId: value.jobId,
    status,
    reason: value.reason,
    report,
    branch: value.branch,
    patch: value.patch,
    changedFiles: value.changedFiles,
    prUrl: value.prUrl,
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
  };
}
