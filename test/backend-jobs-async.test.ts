import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getJob, nowIso } from '../be/src/backend/db.ts';
import { enqueueJob, startWorker } from '../be/src/backend/jobs.ts';
import { openTestDatabase } from './helpers/postgres.ts';

async function seedUser(db: Awaited<ReturnType<typeof openTestDatabase>>): Promise<string> {
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['usr_1', 'one', nowIso()]);
  return 'usr_1';
}

test('jobs: worker tick completes before returning and never overlaps execution', async () => {
  const db = await openTestDatabase();
  const userId = await seedUser(db);
  const order: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const worker = startWorker(db, {
    handlers: {
      sync_repo: async ({ job }) => {
        order.push(`handler:${job.id}`);
        await gate;
        order.push(`done:${job.id}`);
        return { ok: true };
      },
    },
    timeoutMs: 5_000,
    pollMs: 10_000,
  });

  try {
    const { id } = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const first = worker.tick();
    const deadline = Date.now() + 2_000;
    while (order.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(order, [`handler:${id}`], 'the second tick must not start while execution is running');
    assert.equal(await worker.tick(), false);

    release();
    assert.equal(await first, true);
    assert.deepEqual(order, [`handler:${id}`, `done:${id}`]);
    const done = await getJob(db, id);
    assert.equal(done?.status, 'succeeded');
    assert.equal(done?.progress, 100);
  } finally {
    await worker.stop();
    await db.close();
  }
});

test('jobs: worker failures are persisted and reported without rejecting tick', async () => {
  const db = await openTestDatabase();
  const userId = await seedUser(db);
  const errors: Array<{ jobId: string; error: unknown }> = [];
  const worker = startWorker(db, {
    handlers: {
      investigate: async () => { throw new Error('agent boom'); },
    },
    timeoutMs: 5_000,
    pollMs: 10_000,
    onError: (jobId, error) => errors.push({ jobId, error }),
  });

  try {
    const { id } = await enqueueJob(db, { userId, type: 'investigate', payload: {} });
    assert.equal(await worker.tick(), true);
    const failed = await getJob(db, id);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.attempt, 1);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.jobId, id);
    assert.match(String((errors[0]?.error as Error).message), /agent boom/);
  } finally {
    await worker.stop();
    await db.close();
  }
});

test('jobs: worker reschedules after an empty tick', async () => {
  const db = await openTestDatabase();
  const userId = await seedUser(db);
  const worker = startWorker(db, {
    handlers: {
      sync_repo: async () => ({ ok: true }),
    },
    timeoutMs: 5_000,
    pollMs: 50,
  });

  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const { id } = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      const job = await getJob(db, id);
      if (job?.status === 'succeeded') break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal((await getJob(db, id))?.status, 'succeeded');
  } finally {
    await worker.stop();
    await db.close();
  }
});

test('jobs: worker awaits progress reporting and observes running state first', async () => {
  const db = await openTestDatabase();
  const userId = await seedUser(db);
  let observed = '';
  const worker = startWorker(db, {
    handlers: {
      investigate: async ({ job, report }) => {
        await report(40, 'halfway');
        const snapshot = await getJob(db, job.id);
        observed = `${snapshot?.status}:${snapshot?.progress}:${snapshot?.message}`;
        return { ok: true };
      },
    },
    timeoutMs: 5_000,
    pollMs: 10_000,
  });

  try {
    const { id } = await enqueueJob(db, { userId, type: 'investigate', payload: {} });
    assert.equal(await worker.tick(), true);
    assert.equal(observed, 'running:40:halfway');
    const done = await getJob(db, id);
    assert.equal(done?.status, 'succeeded');
    assert.equal(done?.progress, 100);
  } finally {
    await worker.stop();
    await db.close();
  }
});

test('jobs: worker timeout persists failure and propagates to onError', async () => {
  const db = await openTestDatabase();
  const userId = await seedUser(db);
  const errors: Array<{ jobId: string; error: unknown }> = [];
  const worker = startWorker(db, {
    handlers: {
      investigate: async () => new Promise<Record<string, unknown>>(() => {}),
    },
    timeoutMs: 20,
    pollMs: 10_000,
    onError: (jobId, error) => errors.push({ jobId, error }),
  });

  try {
    const { id } = await enqueueJob(db, { userId, type: 'investigate', payload: {} });
    assert.equal(await worker.tick(), true);
    const failed = await getJob(db, id);
    assert.equal(failed?.status, 'failed');
    assert.match(String(failed?.error), /exceeded 20ms/);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.jobId, id);
    assert.match(String((errors[0]?.error as Error).message), /exceeded 20ms/);
  } finally {
    await worker.stop();
    await db.close();
  }
});
