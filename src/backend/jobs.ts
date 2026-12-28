import type { Database, JobRow } from './db.ts';
import { newId, nowIso, toJob } from './db.ts';

export interface EnqueueInput {
  userId: string;
  type: JobRow['type'];
  payload: Record<string, unknown>;
  dedupeKey?: string | null;
  maxAttempts?: number;
}

export interface EnqueuedJob {
  id: string;
  existing: boolean;
}

const RETRYABLE: JobRow['type'][] = ['sync_repo', 'refresh_pr'];

/**
 * Queue a job. Callers add a dedupe key when a second identical click would
 * duplicate work; an active job with that key is returned instead.
 */
export function enqueueJob(db: Database, input: EnqueueInput): EnqueuedJob {
  if (input.dedupeKey) {
    const active = db.prepare(
      "SELECT id FROM jobs WHERE user_id = ? AND dedupe_key = ? AND status IN ('queued','running')",
    ).get(input.userId, input.dedupeKey);
    if (active) return { id: String(active.id), existing: true };
  }
  const id = newId('job');
  const now = nowIso();
  const maxAttempts = input.maxAttempts ?? (RETRYABLE.includes(input.type) ? 3 : 1);
  db.prepare(`
    INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', 0, 'queued', ?, 0, ?, ?, ?, ?)
  `).run(id, input.userId, input.type, JSON.stringify(input.payload), maxAttempts, input.dedupeKey ?? null, now, now);
  return { id, existing: false };
}

export function claimNextJob(db: Database): JobRow | null {
  const row = db.prepare(
    "SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1",
  ).get();
  if (!row) return null;
  const id = String(row.id);
  const now = nowIso();
  const updated = db.prepare(`
    UPDATE jobs SET status = 'running', attempt = attempt + 1, started_at = ?, heartbeat_at = ?, updated_at = ?, message = 'starting'
    WHERE id = ? AND status = 'queued'
  `).run(now, now, now, id);
  if (updated.changes === 0) return null;
  const claimed = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  return claimed ? toJob(claimed) : null;
}

export function reportProgress(db: Database, jobId: string, progress: number, message: string): void {
  const clamped = Math.max(0, Math.min(99, Math.round(progress)));
  db.prepare('UPDATE jobs SET progress = ?, message = ?, heartbeat_at = ?, updated_at = ? WHERE id = ? AND status = ?')
    .run(clamped, message, nowIso(), nowIso(), jobId, 'running');
}

export function completeJob(db: Database, jobId: string, result: Record<string, unknown>): void {
  const now = nowIso();
  db.prepare(`
    UPDATE jobs SET status = 'succeeded', progress = 100, message = 'done', result = ?, error = NULL,
      finished_at = ?, updated_at = ?, heartbeat_at = ?
    WHERE id = ?
  `).run(JSON.stringify(result), now, now, now, jobId);
}

/**
 * A failure only retries when retrying is safe. Investigation, remediation and
 * PR creation are one-shot: repeating them can duplicate side effects.
 */
export function failJob(db: Database, jobId: string, error: string): 'queued' | 'failed' {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!row) return 'failed';
  const job = toJob(row);
  const now = nowIso();
  const canRetry = job.attempt < job.max_attempts;
  if (canRetry) {
    db.prepare(`
      UPDATE jobs SET status = 'queued', message = ?, error = ?, progress = 0, updated_at = ?, heartbeat_at = NULL
      WHERE id = ?
    `).run(`retrying after: ${error}`, error.slice(0, 2000), now, jobId);
    return 'queued';
  }
  db.prepare(`
    UPDATE jobs SET status = 'failed', message = 'failed', error = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(error.slice(0, 4000), now, now, jobId);
  return 'failed';
}

/**
 * Called at startup. A job left `running` by a crash is either retried (when
 * the operation is safe to repeat) or marked failed so the UI never shows a
 * phantom investigation.
 */
export function recoverInterruptedJobs(db: Database, staleMs = 5 * 60 * 1000): number {
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  const rows = db.prepare("SELECT * FROM jobs WHERE status = 'running' OR (status = 'queued' AND attempt > 0)").all();
  let recovered = 0;
  for (const row of rows) {
    const job = toJob(row);
    const heartbeat = job.heartbeat_at ?? job.started_at;
    if (job.status === 'running' && heartbeat && heartbeat > cutoff) continue;
    if (job.status === 'queued' && job.attempt === 0) continue;
    recovered += 1;
    if (job.attempt < job.max_attempts) {
      db.prepare("UPDATE jobs SET status = 'queued', message = 'recovered after interruption', error = ?, updated_at = ? WHERE id = ?")
        .run('interrupted while running; safe to retry', nowIso(), job.id);
      continue;
    }
    db.prepare("UPDATE jobs SET status = 'failed', message = 'interrupted', error = ?, finished_at = ?, updated_at = ? WHERE id = ?")
      .run('interrupted while running; manual review required', nowIso(), nowIso(), job.id);
  }
  return recovered;
}

export interface JobContext {
  db: Database;
  job: JobRow;
  report: (progress: number, message: string) => void;
}

export type JobHandler = (context: JobContext) => Promise<Record<string, unknown>>;

export interface WorkerOptions {
  handlers: Partial<Record<JobRow['type'], JobHandler>>;
  timeoutMs: number;
  pollMs?: number;
  onError?: (jobId: string, error: unknown) => void;
}

export interface Worker {
  stop: () => Promise<void>;
  /** Runs one claim-and-execute cycle. Exposed so tests do not sleep. */
  tick: () => Promise<boolean>;
}

/**
 * Single-process worker. Jobs are durable rows, so a browser refresh (or a
 * server restart) cannot lose an investigation.
 */
export function startWorker(db: Database, options: WorkerOptions): Worker {
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;

  async function execute(job: JobRow): Promise<void> {
    const handler = options.handlers[job.type];
    if (!handler) {
      failJob(db, job.id, `no handler registered for ${job.type}`);
      return;
    }
    const heartbeat = setInterval(() => {
      db.prepare('UPDATE jobs SET heartbeat_at = ?, updated_at = ? WHERE id = ? AND status = ?')
        .run(nowIso(), nowIso(), job.id, 'running');
    }, 10_000);
    heartbeat.unref();

    let timerId: NodeJS.Timeout | null = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => reject(new Error(`job exceeded ${options.timeoutMs}ms`)), options.timeoutMs);
        timerId.unref();
      });
      const result = await Promise.race([
        handler({
          db,
          job,
          report: (progress, message) => reportProgress(db, job.id, progress, message),
        }),
        timeout,
      ]);
      completeJob(db, job.id, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failJob(db, job.id, message);
      options.onError?.(job.id, error);
    } finally {
      clearInterval(heartbeat);
      if (timerId) clearTimeout(timerId);
    }
  }

  async function tick(): Promise<boolean> {
    if (running || stopped) return false;
    running = true;
    try {
      // Reclaim jobs whose worker died without checkpointing (heartbeat
      // older than the stale threshold). Live jobs keep beating, so they
      // are never stolen here.
      recoverInterruptedJobs(db);
      const job = claimNextJob(db);
      if (!job) return false;
      await execute(job);
      return true;
    } finally {
      running = false;
    }
  }

  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      await tick();
      schedule();
    }, options.pollMs ?? 500);
    timer.unref();
  }

  schedule();

  return {
    tick,
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      while (running) await new Promise((resolve) => setTimeout(resolve, 25));
    },
  };
}
