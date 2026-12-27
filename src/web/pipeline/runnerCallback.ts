import { createHash } from 'node:crypto';
import type { Database, JobRow, RemediationRow } from '../db.ts';
import { newId, nowIso } from '../db.ts';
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
export function applyRunnerResult(db: Database, job: JobRow, result: RunnerResult): RunnerCallbackOutcome {
  const refs = payloadRefs(job);
  if (!refs) throw new Error('runner job payload is malformed');
  if (result.jobId !== job.id) throw new Error('callback job id does not match');
  if (isExpired(refs.expiresAt)) throw new Error('runner job has expired');

  const row = db.prepare('SELECT * FROM remediations WHERE id = ? AND user_id = ?').get(refs.remediationId, job.user_id);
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
  const runMeta = mergeRunMeta(row.run_meta === null ? null : String(row.run_meta), {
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
  db.prepare(`
    UPDATE remediations SET status = ?, report = ?, diff = ?, changed_files = ?, error = ?,
      run_meta = ?, finished_at = ?
    WHERE id = ?
  `).run(
    status,
    report === null ? null : JSON.stringify(report),
    result.patch,
    JSON.stringify(changedFiles),
    error,
    runMeta,
    finishedAt,
    String(row.id),
  );

  // If runner created a PR, record it for the UI.
  if (result.prUrl) {
    const existing = db.prepare('SELECT id FROM pull_requests WHERE remediation_id = ?').get(String(row.id));
    if (!existing) {
      const prId = newId('pr');
      const numberMatch = /\/pull\/(\d+)(?:$|[/?#])/.exec(result.prUrl);
      const prNumber = numberMatch ? Number.parseInt(numberMatch[1], 10) : null;
      db.prepare(`
        INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, url, number, branch, title, state, error, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'created', ?, ?, ?, ?, 'open', NULL, ?, ?)
      `).run(prId, String(row.id), String(row.repo_id), String(row.user_id), result.prUrl, prNumber, result.branch, 'DriftLock remediation', nowIso(), nowIso());
    }
  }

  return { remediationId: String(row.id), status, proven };
}
