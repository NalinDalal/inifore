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
export async function enqueueJob(db: Database, input: EnqueueInput): Promise<EnqueuedJob> {
  const id = newId('job');
  const now = nowIso();
  const maxAttempts = input.maxAttempts ?? (RETRYABLE.includes(input.type) ? 3 : 1);
  const insertSql = `
    INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at)
    VALUES ($1, $2, $3, 'queued', 0, 'queued', $4, 0, $5, $6, $7, $8)
  `;
  const insertParams = [
    id,
    input.userId,
    input.type,
    JSON.stringify(input.payload),
    maxAttempts,
    input.dedupeKey ?? null,
    now,
    now,
  ];
  if (!input.dedupeKey) {
    await db.run(insertSql, insertParams);
    return { id, existing: false };
  }
  return db.transaction(async (tx) => {
    const active = await tx.get(
      "SELECT id FROM jobs WHERE user_id = $1 AND dedupe_key = $2 AND status IN ('queued','running')",
      [input.userId, input.dedupeKey],
    );
    if (active) return { id: String(active['id']), existing: true };
    const inserted = await tx.run(`${insertSql} ON CONFLICT DO NOTHING`, insertParams);
    if (inserted.changes === 0) {
      const concurrent = await tx.get(
        "SELECT id FROM jobs WHERE user_id = $1 AND dedupe_key = $2 AND status IN ('queued','running')",
        [input.userId, input.dedupeKey],
      );
      return { id: concurrent ? String(concurrent['id']) : id, existing: true };
    }
    return { id, existing: false };
  });
}

export async function claimNextJob(db: Database): Promise<JobRow | null> {
  const now = nowIso();
  const claimed = await db.get(
    `UPDATE jobs SET status = 'running', attempt = attempt + 1, started_at = $1, heartbeat_at = $2,
       updated_at = $3, message = 'starting'
     WHERE id = (
       SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1
     ) AND status = 'queued'
     RETURNING *`,
    [now, now, now],
  );
  return claimed ? toJob(claimed) : null;
}

export async function reportProgress(db: Database, jobId: string, progress: number, message: string): Promise<void> {
  const clamped = Math.max(0, Math.min(99, Math.round(progress)));
  const now = nowIso();
  await db.run(
    'UPDATE jobs SET progress = $1, message = $2, heartbeat_at = $3, updated_at = $4 WHERE id = $5 AND status = $6',
    [clamped, message, now, now, jobId, 'running'],
  );
}

export async function completeJob(db: Database, jobId: string, result: Record<string, unknown>): Promise<void> {
  const now = nowIso();
  await db.run(
    `UPDATE jobs SET status = 'succeeded', progress = 100, message = 'done', result = $1, error = NULL,
       finished_at = $2, updated_at = $3, heartbeat_at = $4
     WHERE id = $5`,
    [JSON.stringify(result), now, now, now, jobId],
  );
}

/**
 * A failure only retries when retrying is safe. Investigation, remediation and
 * PR creation are one-shot: repeating them can duplicate side effects.
 */
export async function failJob(db: Database, jobId: string, error: string): Promise<'queued' | 'failed'> {
  const row = await db.get('SELECT * FROM jobs WHERE id = $1', [jobId]);
  if (!row) return 'failed';
  const job = toJob(row);
  const now = nowIso();
  const canRetry = job.attempt < job.max_attempts;
  if (canRetry) {
    await db.run(
      `UPDATE jobs SET status = 'queued', message = $1, error = $2, progress = 0, updated_at = $3, heartbeat_at = NULL
       WHERE id = $4`,
      [`retrying after: ${error}`, error.slice(0, 2000), now, jobId],
    );
    return 'queued';
  }
  await db.run(
    `UPDATE jobs SET status = 'failed', message = 'failed', error = $1, finished_at = $2, updated_at = $3
     WHERE id = $4`,
    [error.slice(0, 4000), now, now, jobId],
  );
  return 'failed';
}

/**
 * Called at startup. A job left `running` by a crash is either retried (when
 * the operation is safe to repeat) or marked failed so the UI never shows a
 * phantom investigation.
 */
export async function recoverInterruptedJobs(db: Database, staleMs = 5 * 60 * 1000): Promise<number> {
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  return db.transaction(async (tx) => {
    const rows = await tx.all("SELECT * FROM jobs WHERE status = 'running' OR (status = 'queued' AND attempt > 0)");
    let recovered = 0;
    for (const row of rows) {
      const job = toJob(row);
      const heartbeat = job.heartbeat_at ?? job.started_at;
      if (job.status === 'running' && heartbeat && heartbeat > cutoff) continue;
      if (job.status === 'queued' && job.attempt === 0) continue;
      recovered += 1;
      if (job.attempt < job.max_attempts) {
        await tx.run(
          "UPDATE jobs SET status = 'queued', message = 'recovered after interruption', error = $1, updated_at = $2 WHERE id = $3",
          ['interrupted while running; safe to retry', nowIso(), job.id],
        );
        continue;
      }
      await tx.run(
        "UPDATE jobs SET status = 'failed', message = 'interrupted', error = $1, finished_at = $2, updated_at = $3 WHERE id = $4",
        ['interrupted while running; manual review required', nowIso(), nowIso(), job.id],
      );
    }
    return recovered;
  });
}

export interface JobContext {
  db: Database;
  job: JobRow;
  report: (progress: number, message: string) => void | Promise<void>;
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

  async function touchHeartbeat(jobId: string): Promise<void> {
    const now = nowIso();
    await db.run('UPDATE jobs SET heartbeat_at = $1, updated_at = $2 WHERE id = $3 AND status = $4', [
      now,
      now,
      jobId,
      'running',
    ]);
  }

  async function execute(job: JobRow): Promise<void> {
    const handler = options.handlers[job.type];
    if (!handler) {
      await failJob(db, job.id, `no handler registered for ${job.type}`);
      return;
    }
    const heartbeat = setInterval(() => {
      void touchHeartbeat(job.id).catch((error) => { options.onError?.(job.id, error); });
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
          report: async (progress, message) => { await reportProgress(db, job.id, progress, message); },
        }),
        timeout,
      ]);
      await completeJob(db, job.id, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await failJob(db, job.id, message);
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
      await recoverInterruptedJobs(db);
      const job = await claimNextJob(db);
      if (!job) return false;
      await execute(job);
      return true;
    } finally {
      running = false;
    }
  }

  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void (async () => {
        try {
          await tick();
        } catch (error) {
          try {
            options.onError?.('worker', error);
          } catch {
            // An error reporter must not stop the polling loop.
          }
        } finally {
          schedule();
        }
      })();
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
