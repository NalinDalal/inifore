import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase, getJob, nowIso } from '../src/backend/db.ts';
import { loadConfig } from '../src/backend/config.ts';
import { startScheduler } from '../src/backend/scheduler.ts';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  recoverInterruptedJobs,
  reportProgress,
} from '../src/backend/jobs.ts';

function seedUser(db: ReturnType<typeof openDatabase>): string {
  db.prepare('INSERT INTO users (id, login, created_at) VALUES (?, ?, ?)').run('usr_1', 'one', nowIso());
  return 'usr_1';
}

test('jobs: dedupe only collapses an active identical job', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const first = enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    const second = enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    assert.equal(first.existing, false);
    assert.equal(second.existing, true);
    assert.equal(second.id, first.id);

    const claimed = claimNextJob(db);
    assert.ok(claimed);
    completeJob(db, claimed.id, { ok: true });

    const third = enqueueJob(db, { userId, type: 'sync_repo', payload: { repoId: 'r1' }, dedupeKey: 'sync:r1' });
    assert.equal(third.existing, false);
    assert.notEqual(third.id, first.id);
  } finally {
    db.close();
  }
});

test('scheduler: auto-sync queues monitored repos only and dedupes active syncs', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const now = nowIso();
    const insert = db.prepare(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at, removed_at)
      VALUES (?, ?, 'local', 'o', ?, ?, '/tmp/x', ?, ?, ?)`);
    insert.run('r1', userId, 'a', 'o/a', 1, now, null);
    insert.run('r2', userId, 'b', 'o/b', 0, now, null);
    insert.run('r3', userId, 'c', 'o/c', 1, now, now);
    const config = loadConfig({ DRIFTLOCK_AUTO_SYNC_MS: '60000', DRIFTLOCK_SECRET: 'scheduler-secret' });
    const scheduler = startScheduler(db, config);
    try {
      assert.equal(scheduler.tick(), 1, 'only the active monitored repo is queued');
      assert.equal(scheduler.tick(), 0, 'an active sync job is not duplicated');
      const jobs = db.prepare('SELECT type, payload FROM jobs').all() as Array<{ type: string; payload: string }>;
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]?.type, 'sync_repo');
      assert.deepEqual(JSON.parse(jobs[0]?.payload ?? '{}'), { repoId: 'r1' });
    } finally {
      scheduler.stop();
    }
  } finally {
    db.close();
  }
});

test('jobs: progress is clamped and never reports success before completion', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const { id } = enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const claimed = claimNextJob(db);
    assert.ok(claimed);
    reportProgress(db, id, 150, 'almost');
    const running = getJob(db, id);
    assert.equal(running?.progress, 99);
    assert.equal(running?.status, 'running');

    reportProgress(db, id, -5, 'starting');
    assert.equal(getJob(db, id)?.progress, 0);

    completeJob(db, id, { scanned: 3 });
    const done = getJob(db, id);
    assert.equal(done?.status, 'succeeded');
    assert.equal(done?.progress, 100);
    assert.equal(done?.message, 'done');
  } finally {
    db.close();
  }
});

test('jobs: sync retries up to its budget, while investigations never retry', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const sync = enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    claimNextJob(db);
    assert.equal(failJob(db, sync.id, 'network down'), 'queued');
    const retried = getJob(db, sync.id);
    assert.equal(retried?.status, 'queued');
    assert.equal(retried?.attempt, 1);
    assert.equal(retried?.max_attempts, 3);

    claimNextJob(db);
    failJob(db, sync.id, 'again');
    claimNextJob(db);
    assert.equal(failJob(db, sync.id, 'final'), 'failed');
    const failed = getJob(db, sync.id);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.error, 'final');

    const investigate = enqueueJob(db, { userId, type: 'investigate', payload: {} });
    claimNextJob(db);
    assert.equal(failJob(db, investigate.id, 'agent crashed'), 'failed');
    const oneShot = getJob(db, investigate.id);
    assert.equal(oneShot?.status, 'failed');
    assert.equal(oneShot?.max_attempts, 1);
  } finally {
    db.close();
  }
});

test('jobs: interrupted work is retried only when that is safe', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const sync = enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    const remediate = enqueueJob(db, { userId, type: 'remediate', payload: {} });

    // Simulate a crash mid-run: claim both, then age the heartbeat.
    claimNextJob(db);
    claimNextJob(db);
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE jobs SET heartbeat_at = ?, started_at = ? WHERE id = ?').run(old, old, sync.id);
    db.prepare('UPDATE jobs SET heartbeat_at = ?, started_at = ? WHERE id = ?').run(old, old, remediate.id);

    const recovered = recoverInterruptedJobs(db, 5 * 60 * 1000);
    assert.equal(recovered, 2);
    assert.equal(getJob(db, sync.id)?.status, 'queued');
    assert.equal(getJob(db, remediate.id)?.status, 'failed');
    assert.match(String(getJob(db, remediate.id)?.error), /manual review/);
  } finally {
    db.close();
  }
});

test('jobs: a live heartbeat is left alone by recovery', () => {
  const db = openDatabase(':memory:');
  try {
    const userId = seedUser(db);
    const sync = enqueueJob(db, { userId, type: 'sync_repo', payload: {} });
    claimNextJob(db);
    const recovered = recoverInterruptedJobs(db);
    assert.equal(recovered, 0);
    assert.equal(getJob(db, sync.id)?.status, 'running');
  } finally {
    db.close();
  }
});
