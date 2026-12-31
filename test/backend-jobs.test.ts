import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nowIso } from '../be/src/backend/db.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import { startScheduler } from '../be/src/backend/scheduler.ts';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  recoverInterruptedJobs,
  reportProgress,
} from '../be/src/backend/jobs.ts';
import { getJob } from '../be/src/backend/db.ts';
import { openTestDatabase } from './helpers/postgres.ts';

async function seedUser(db: Awaited<ReturnType<typeof openTestDatabase>>): Promise<string> {
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['usr_1', 'one', nowIso()]);
  return 'usr_1';
}

test('jobs: dedupe only collapses an active identical job', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const first = await enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    const second = await enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    assert.equal(first.existing, false);
    assert.equal(second.existing, true);
    assert.equal(second.id, first.id);

    const claimed = await claimNextJob(db);
    assert.ok(claimed);
    await completeJob(db, claimed.id, { ok: true });

    const third = await enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    assert.equal(third.existing, false);
    assert.notEqual(third.id, first.id);
  } finally {
    await db.close();
  }
});

test('scheduler: auto-sync queues monitored repos only and dedupes active syncs', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const now = nowIso();
    const insert = `INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at, removed_at)
      VALUES ($1, $2, 'local', 'o', $3, $4, '/tmp/x', $5, $6, $7)`;
    await db.run(insert, ['r1', userId, 'a', 'o/a', true, now, null]);
    await db.run(insert, ['r2', userId, 'b', 'o/b', false, now, null]);
    await db.run(insert, ['r3', userId, 'c', 'o/c', true, now, now]);
    const config = loadConfig({ DRIFTLOCK_AUTO_SYNC_MS: '60000', DRIFTLOCK_SECRET: 'scheduler-secret' });
    const scheduler = startScheduler(db, config);
    try {
      assert.equal(await scheduler.tick(), 1, 'only the active monitored repo is queued');
      assert.equal(await scheduler.tick(), 0, 'an active sync job is not duplicated');
      const jobs = await db.all('SELECT type, payload FROM jobs') as Array<{ type: string; payload: string }>;
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]?.type, 'sync_repo');
      assert.deepEqual(JSON.parse(jobs[0]?.payload ?? '{}'), { repoId: 'r1' });
    } finally {
      scheduler.stop();
    }
  } finally {
    await db.close();
  }
});

test('scheduler: background polling queues new monitored repos without duplicate ticks', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at)
      VALUES ('r1', $1, 'local', 'o', 'r', 'o/r', '/tmp/x', $2, $3)`, [userId, true, nowIso()]);
    const config = loadConfig({ DRIFTLOCK_AUTO_SYNC_MS: '50', DRIFTLOCK_SECRET: 'scheduler-secret' });
    const scheduler = startScheduler(db, config);
    try {
      const deadline = Date.now() + 2_000;
      let queued = 0;
      while (Date.now() < deadline) {
        queued = Number((await db.get('SELECT COUNT(*) AS n FROM jobs'))?.n ?? 0);
        if (queued === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(queued, 1);
      assert.equal(await scheduler.tick(), 0, 'background tick is deduped by an active sync');
    } finally {
      scheduler.stop();
    }
  } finally {
    await db.close();
  }
});

test('jobs: progress is clamped and never reports success before completion', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const { id } = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const claimed = await claimNextJob(db);
    assert.ok(claimed);
    await reportProgress(db, id, 150, 'almost');
    const running = await getJob(db, id);
    assert.equal(running?.progress, 99);
    assert.equal(running?.status, 'running');

    await reportProgress(db, id, -5, 'starting');
    assert.equal((await getJob(db, id))?.progress, 0);

    await completeJob(db, id, { scanned: 3 });
    const done = await getJob(db, id);
    assert.equal(done?.status, 'succeeded');
    assert.equal(done?.progress, 100);
    assert.equal(done?.message, 'done');
  } finally {
    await db.close();
  }
});

test('jobs: sync retries up to its budget, while investigations never retry', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const sync = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    await claimNextJob(db);
    assert.equal(await failJob(db, sync.id, 'network down'), 'queued');
    const retried = await getJob(db, sync.id);
    assert.equal(retried?.status, 'queued');
    assert.equal(retried?.attempt, 1);
    assert.equal(retried?.max_attempts, 3);

    await claimNextJob(db);
    await failJob(db, sync.id, 'again');
    await claimNextJob(db);
    assert.equal(await failJob(db, sync.id, 'final'), 'failed');
    const failed = await getJob(db, sync.id);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.error, 'final');

    const investigate = await enqueueJob(db, { userId, type: 'investigate', payload: {} });
    await claimNextJob(db);
    assert.equal(await failJob(db, investigate.id, 'agent crashed'), 'failed');
    const oneShot = await getJob(db, investigate.id);
    assert.equal(oneShot?.status, 'failed');
    assert.equal(oneShot?.max_attempts, 1);
  } finally {
    await db.close();
  }
});

test('jobs: interrupted work is retried only when that is safe', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const sync = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const remediate = await enqueueJob(db, { userId, type: 'remediate', payload: {} });

    // Simulate a crash mid-run: claim both, then age the heartbeat.
    await claimNextJob(db);
    await claimNextJob(db);
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await db.run('UPDATE jobs SET heartbeat_at = $1, started_at = $2 WHERE id = $3', [old, old, sync.id]);
    await db.run('UPDATE jobs SET heartbeat_at = $1, started_at = $2 WHERE id = $3', [old, old, remediate.id]);

    const recovered = await recoverInterruptedJobs(db, 5 * 60 * 1000);
    assert.equal(recovered, 2);
    assert.equal((await getJob(db, sync.id))?.status, 'queued');
    assert.equal((await getJob(db, remediate.id))?.status, 'failed');
    assert.match(String((await getJob(db, remediate.id))?.error), /manual review/);
  } finally {
    await db.close();
  }
});

test('jobs: a live heartbeat is left alone by recovery', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const sync = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    await claimNextJob(db);
    const recovered = await recoverInterruptedJobs(db);
    assert.equal(recovered, 0);
    assert.equal((await getJob(db, sync.id))?.status, 'running');
  } finally {
    await db.close();
  }
});

test('jobs: concurrent claims award a single job exactly once', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    const { id } = await enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const [first, second] = await Promise.all([claimNextJob(db), claimNextJob(db)]);
    assert.equal([first, second].filter((job) => job !== null).length, 1);
    assert.equal((first ?? second)?.id, id);
    assert.equal((await getJob(db, id))?.status, 'running');
  } finally {
    await db.close();
  }
});

test('scheduler: concurrent tick calls share one in-flight poll', async () => {
  const db = await openTestDatabase();
  try {
    const userId = await seedUser(db);
    await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at)
      VALUES ('r1', $1, 'local', 'o', 'r', 'o/r', '/tmp/x', $2, $3)`, [userId, true, nowIso()]);
    const config = loadConfig({ DRIFTLOCK_AUTO_SYNC_MS: '60000', DRIFTLOCK_SECRET: 'scheduler-secret' });
    const scheduler = startScheduler(db, config);
    try {
      const [first, second] = await Promise.all([scheduler.tick(), scheduler.tick()]);
      assert.equal(first, 1);
      assert.equal(second, 1, 'concurrent call joins the in-flight tick instead of starting another');
      assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM jobs'))?.n ?? 0), 1);
      assert.equal(await scheduler.tick(), 0, 'a later tick is deduped by the active job');
    } finally {
      scheduler.stop();
    }
  } finally {
    await db.close();
  }
});
