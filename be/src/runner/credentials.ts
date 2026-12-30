import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from '../backend/db.ts';
import {
  consumeRunnerCredential,
  getRunnerCredential,
  issueRunnerCredential,
  listRunnerCredentialsForJob,
  revokeRunnerCredential,
  type RunnerCredentialRow,
} from '../backend/db.ts';
import { deriveJobToken, tokenMatches, type RunnerJob } from './protocol.ts';

/** How long a runner credential stays valid before expiry. */
export const RUNNER_CREDENTIAL_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Scoped runner credential. Bound to exactly one user, repository, job, and
 * execution attempt. The runner presents this to authenticate with the
 * control plane; it is never the master secret.
 */
export interface RunnerCredential {
  id: string;
  userId: string;
  repoId: string;
  jobId: string;
  attempt: number;
  nonce: string;
  expiresAt: string;
}

/** Validation result: either a valid credential or a specific rejection reason. */
export interface CredentialValidation {
  ok: true;
  credential: RunnerCredential;
} | {
  ok: false;
  reason: 'not_found' | 'expired' | 'consumed' | 'revoked' | 'binding_mismatch' | 'invalid_signature';
}

/**
 * Issues a short-lived runner credential bound to a specific user, repository,
 * job, and execution attempt. The nonce is the unguessable secret the runner
 * presents; the jobToken is derived from the server secret and the job id.
 *
 * Returns the credential plus the jobToken. The caller must deliver both to
 * the runner out of band (never in workflow YAML or inputs).
 */
export async function issueRunnerCredentialScoped(
  db: Database,
  input: {
    userId: string;
    repoId: string;
    jobId: string;
    attempt: number;
    ttlMs?: number;
    secret: string;
  },
): Promise<{ credential: RunnerCredential; jobToken: string }> {
  const { id, nonce, expiresAt } = await issueRunnerCredential(db, {
    userId: input.userId,
    repoId: input.repoId,
    jobId: input.jobId,
    attempt: input.attempt,
    ttlMs: input.ttlMs,
  });
  const jobToken = deriveJobToken(input.secret, input.jobId);
  return {
    credential: { id, userId: input.userId, repoId: input.repoId, jobId: input.jobId, attempt: input.attempt, nonce, expiresAt },
    jobToken,
  };
}

/**
 * Validates a runner credential presented by a runner. Checks:
 * - nonce exists
 * - not expired
 * - not already consumed (replay protection)
 * - not revoked
 * - job token signature matches the job id
 * - credential bindings match the requested user/repo/job/attempt
 *
 * On success, the credential is marked consumed (single-use).
 */
export async function validateRunnerCredential(
  db: Database,
  input: {
    nonce: string;
    jobToken: string;
    secret: string;
    expectedUserId: string;
    expectedRepoId: string;
    expectedJobId: string;
    expectedAttempt: number;
  },
): Promise<CredentialValidation> {
  const row = await getRunnerCredential(db, input.nonce);
  if (!row) return { ok: false, reason: 'not_found' };

  const now = Date.now();
  if (Date.parse(row.expiresAt) <= now) return { ok: false, reason: 'expired' };
  if (row.consumedAt !== null) return { ok: false, reason: 'consumed' };
  if (row.revokedAt !== null) return { ok: false, reason: 'revoked' };

  // Binding checks: prevent cross-user, cross-repo, cross-job, cross-attempt use.
  if (row.userId !== input.expectedUserId) return { ok: false, reason: 'binding_mismatch' };
  if (row.repoId !== input.expectedRepoId) return { ok: false, reason: 'binding_mismatch' };
  if (row.jobId !== input.expectedJobId) return { ok: false, reason: 'binding_mismatch' };
  if (row.attempt !== input.expectedAttempt) return { ok: false, reason: 'binding_mismatch' };

  // Signature check: the jobToken must be derivable from the server secret + job id.
  const expectedToken = deriveJobToken(input.secret, input.expectedJobId);
  if (!tokenMatches(expectedToken, input.jobToken)) return { ok: false, reason: 'invalid_signature' };

  // Mark consumed for replay protection.
  const consumed = await consumeRunnerCredential(db, input.nonce);
  if (!consumed) return { ok: false, reason: 'consumed' };

  return {
    ok: true,
    credential: {
      id: row.id,
      userId: row.userId,
      repoId: row.repoId,
      jobId: row.jobId,
      attempt: row.attempt,
      nonce: row.nonce,
      expiresAt: row.expiresAt,
    },
  };
}

/**
 * Revokes a runner credential so it can never be used again. Used when a job
 * is cancelled or the runner reports failure.
 */
export async function revokeRunnerCredentialScoped(
  db: Database,
  nonce: string,
): Promise<void> {
  await revokeRunnerCredential(db, nonce);
}

/**
 * Lists all credentials issued for a job, for auditing and cleanup.
 * Redacted: nonces are never returned in full.
 */
export async function listRunnerCredentialsForJobRedacted(
  db: Database,
  jobId: string,
): Promise<Array<{ id: string; attempt: number; expiresAt: string; consumedAt: string | null; revokedAt: string | null }>> {
  const rows = await listRunnerCredentialsForJob(db, jobId);
  return rows.map((row) => ({
    id: row.id,
    attempt: row.attempt,
    expiresAt: row.expiresAt,
    consumedAt: row.consumedAt,
    revokedAt: row.revokedAt,
  }));
}

/**
 * Redacts a nonce for safe logging. Never log full nonces.
 */
export function redactNonce(nonce: string): string {
  if (nonce.length <= 8) return '***';
  return `${nonce.slice(0, 4)}…${nonce.slice(-4)}`;
}

/**
 * Computes a constant-time HMAC binding string for audit logging without
 * exposing the credential value.
 */
export function credentialBindingHmac(secret: string, credential: RunnerCredential): string {
  return createHmac('sha256', secret)
    .update(`runner-cred:${credential.userId}:${credential.repoId}:${credential.jobId}:${credential.attempt}`)
    .digest('hex');
}

/**
 * Type guard: narrows a RunnerJob to confirm it has all fields needed for
 * GitHub-hosted execution (clone URL, owner, name, default branch).
 */
export function isGithubRunnerJob(job: RunnerJob): job is RunnerJob & {
  repo: { cloneUrl: string; owner: string; name: string; defaultBranch: string };
} {
  return Boolean(
    job.repo.cloneUrl && job.repo.owner && job.repo.name && job.repo.defaultBranch,
  );
}

/**
 * Derives the workflow dispatch inputs from a runner job. These inputs are
 * safe to place in GitHub Actions workflow_dispatch: they contain no secrets,
 * only references (job id, job URL, callback URL) and the per-job token
 * (which is itself a derived HMAC, not the master secret).
 */
export function workflowDispatchInputsFromJob(
  job: RunnerJob,
  jobUrl: string,
  callbackUrl: string,
): { jobId: string; jobToken: string; jobUrl: string; callbackUrl: string } {
  return {
    jobId: job.jobId,
    jobToken: job.jobToken,
    jobUrl,
    callbackUrl,
  };
}
