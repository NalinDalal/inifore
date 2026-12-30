import { createHash } from 'node:crypto';
import type { Database, JobRow, RemediationRow } from '../db.ts';
import {
  getRemediationByIdForUser,
  nowIso,
  recordRunnerPullRequest,
  updateRemediationFromRunner,
} from '../db.ts';
import { isExpired } from '../../runner/protocol.ts';
import type { RunnerResult } from '../../runner/protocol.ts';

export interface RunnerCallbackOutcome {
  remediationId: string;
  status: RemediationRow['status'];
  proven: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadRefs(job: JobRow): { remediationId: string; expiresAt: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(job.payload); } catch { return null; }
  if (!isRecord(parsed)) return null;
  if (typeof parsed.remediationId !== 'string' || typeof parsed.expiresAt !== 'string') return null;
  return { remediationId: parsed.remediationId, expiresAt: parsed.expiresAt };
}

function mergeRunMeta(existing: string | null, update: Record<string, unknown>): string {
  let base: Record<string, unknown> = {};
  if (existing) {
    try {
      const parsed: unknown = JSON.parse(existing);
      if (isRecord(parsed)) base = { ...parsed };
    } catch {
      // keep empty base; a corrupt log must not block recording a real result
    }
  }
  const previousRunner = isRecord(base.runner) ? base.runner : {};
  const nextRunner = isRecord(update.runner) ? { ...previousRunner, ...update.runner } : previousRunner;
  return JSON.stringify({ ...base, ...update, runner: nextRunner });
}

/**
 * Applies a verified runner callback to the durable remediation row. The
 * runner is authoritative only for what the deterministic gates proved; a
 * result that claims success without `report.proven` is downgraded, never
 * trusted.
 */
export async function applyRunnerResult(db: Database, job: JobRow, result: RunnerResult): Promise<RunnerCallbackOutcome> {
  const refs = payloadRefs(job);
  if (!refs) throw new Error('runner job payload is malformed');
  if (result.jobId !== job.id) throw new Error('callback job id does not match');
  if (isExpired(refs.expiresAt)) throw new Error('runner job has expired');

  const row = await getRemediationByIdForUser(db, refs.remediationId, job.user_id);
  if (!row) throw new Error('remediation for this runner job no longer exists');

  const report = result.report;
  const proven = result.status === 'succeeded' && report !== null && report.proven;
  const status: RemediationRow['status'] = proven ? 'proven' : report !== null ? 'not_proven' : 'failed';
  const error = status === 'proven'
    ? null
    : status === 'not_proven'
      ? (result.reason ?? 'proof gates did not pass')
      : (result.reason ?? 'runner failed');
  const patchDigest = result.patch !== null ? createHash('sha256').update(result.patch).digest('hex') : null;
  const finishedAt = nowIso();
  const runMeta = mergeRunMeta(row.run_meta, {
    runner: {
      jobId: result.jobId,
      status: result.status,
      branch: result.branch,
      prUrl: result.prUrl,
      startedAt: result.startedAt,
      finishedAt: result.finishedAt,
      receivedAt: finishedAt,
      patchDigest,
      patchLength: result.patch === null ? 0 : result.patch.length,
      gates: report?.proof?.gates ?? [],
    },
    finishedAt,
  });

  const changedFiles = result.changedFiles.length > 0 ? result.changedFiles : (result.files ?? []).map((f) => f.path);
  await db.transaction(async (tx) => {
    await updateRemediationFromRunner(tx, row.id, {
      status,
      report: report === null ? null : JSON.stringify(report),
      diff: result.patch,
      changedFiles: JSON.stringify(changedFiles),
      error,
      runMeta,
      finishedAt,
    });

    // If runner created a PR, record it for the UI.
    if (result.prUrl) {
      const numberMatch = /\/pull\/(\d+)(?:$|[/?#])/.exec(result.prUrl);
      const prNumber = numberMatch ? Number.parseInt(numberMatch[1], 10) : null;
      await recordRunnerPullRequest(tx, {
        remediationId: row.id,
        repoId: row.repo_id,
        userId: row.user_id,
        url: result.prUrl,
        number: prNumber,
        branch: result.branch,
      });
    }
  });

  return { remediationId: row.id, status, proven };
}
