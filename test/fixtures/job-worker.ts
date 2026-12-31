import { openDatabase, type Database, type JobRow } from '../../be/src/backend/db.ts';
import { enqueueJob, startWorker, type JobHandler } from '../../be/src/backend/jobs.ts';

/**
 * Standalone job-worker process used by Phase 2B.5 concurrency verification.
 *
 * It runs the real `startWorker` claim loop against a real PostgreSQL database
 * from its own OS process, with controlled handlers so no GitHub, agent or AI
 * integration is ever reached. Coordination uses rows in `worker_executions`
 * and a `worker_gate` row instead of timing, so assertions are deterministic.
 *
 * Modes (WORKER_MODE):
 *   immediate  — record start/done and succeed
 *   barrier    — record start, block until the test opens the gate, then done
 *   crash      — record start, then exit(7) while holding the job
 *   fail       — record start, then throw on every attempt (retry/terminal paths)
 *   fail_once  — throw on attempt 1, succeed afterwards (retry-then-succeed)
 *   enqueue    — enqueue one deduped job, print the result, exit (no worker)
 */

const TYPES: JobRow['type'][] = [
  'sync_repo',
  'refresh_pr',
  'investigate',
  'remediate',
  'dispatch_runner',
  'create_pr',
];

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`job-worker: ${name} is required`);
    process.exit(2);
  }
  return value;
}

const url = requiredEnv('DATABASE_URL');
const workerId = process.env['WORKER_ID']?.trim() || 'worker';
const mode = process.env['WORKER_MODE']?.trim() || 'immediate';
const gateTimeoutMs = Number(process.env['GATE_TIMEOUT_MS'] ?? '30000');

async function openFixtureDb(): Promise<Database> {
  // The test owns migrations; a worker must never race the migration lock.
  return openDatabase(url, { migrations: false });
}

if (mode === 'enqueue') {
  const db = await openFixtureDb();
  try {
    const userId = requiredEnv('WORKER_USER_ID');
    const dedupeKey = requiredEnv('WORKER_DEDUPE_KEY');
    const type = (process.env['WORKER_JOB_TYPE']?.trim() || 'sync_repo') as JobRow['type'];
    const result = await enqueueJob(db, { userId, type, payload: { note: 'dedupe-race' }, dedupeKey });
    console.log(`RESULT ${JSON.stringify({ worker: workerId, id: result.id, existing: result.existing })}`);
  } finally {
    await db.close();
  }
  process.exit(0);
}

const db = await openFixtureDb();

async function record(target: Database, job: JobRow, phase: 'start' | 'done'): Promise<void> {
  await target.run(
    'INSERT INTO worker_executions (job_id, worker_id, attempt, phase) VALUES ($1, $2, $3, $4)',
    [job.id, workerId, job.attempt, phase],
  );
}

async function awaitGate(target: Database): Promise<void> {
  const deadline = Date.now() + gateTimeoutMs;
  while (Date.now() < deadline) {
    const row = await target.get('SELECT released FROM worker_gate WHERE id = 1');
    if (row?.['released'] === true) return;
    await new Promise((resolveDelay) => {
      const timer = setTimeout(resolveDelay, 25);
      timer.unref?.();
    });
  }
  throw new Error(`gate was never opened within ${gateTimeoutMs}ms`);
}

const run: JobHandler = async ({ db: target, job }) => {
  await record(target, job, 'start');
  if (mode === 'crash') process.exit(7);
  if (mode === 'fail') throw new Error('controlled handler failure');
  if (mode === 'fail_once' && job.attempt <= 1) throw new Error('controlled first-attempt failure');
  if (mode === 'barrier') await awaitGate(target);
  await record(target, job, 'done');
  return { worker: workerId, type: job.type };
};

const handlers: Partial<Record<JobRow['type'], JobHandler>> = {
  sync_repo: run,
  refresh_pr: run,
  investigate: run,
  remediate: run,
  dispatch_runner: run,
  create_pr: run,
};

const worker = startWorker(db, {
  handlers,
  timeoutMs: Number(process.env['WORKER_TIMEOUT_MS'] ?? '60000'),
  pollMs: Number(process.env['WORKER_POLL_MS'] ?? '100'),
  onError: (jobId, error) => {
    console.error(`job-worker error ${jobId}: ${error instanceof Error ? error.message : String(error)}`);
  },
});

console.log(`WORKER_READY ${workerId} mode=${mode}`);

// Workers run until the test kills them; SIGTERM/SIGINT only stop the poll loop
// so an in-flight job is not torn down mid-assertion.
const shutdown = async (): Promise<void> => {
  await worker.stop().catch(() => undefined);
  await db.close().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });

// Keep the event loop alive between polls: the worker runs until the test
// signals SIGTERM/SIGINT, at which point the handlers above exit explicitly.
setInterval(() => undefined, 1_000);
