import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import {
  beginInvestigation,
  beginRemediation,
  finishInvestigation,
  getJob,
  getRemediationByIdForUser,
  getRepoRecordById,
  nowIso,
} from '../be/src/backend/db.ts';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';
import type { RunnerResult } from '../src/runner/protocol.ts';
import { deriveJobToken, signWithToken } from '../src/runner/protocol.ts';
import { openTestDatabase } from './helpers/postgres.ts';

const NOW = '2026-01-01T00:00:00.000Z';

async function seedDb(db: Database): Promise<{ db: Database; remediationId: string; driftId: string; repoId: string; userId: string; secret: string }> {
  const now = nowIso();
  const userId = 'u1';
  const repoId = 'r1';
  const driftId = 'd1';

  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', [userId, 'one', now]);
  await db.run(`
    INSERT INTO installations (id, user_id, installation_id, account_login, account_type, created_at)
    VALUES ($1, $2, 1, 'one', 'User', $3)
  `, ['inst_1', userId, now]);
  await db.run(`
    INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, installation_id, created_at)
    VALUES ($1, $2, 'github', 'o', 'one', 'o/one', '/tmp/one', 'main', TRUE, 'inst_1', $3)
  `, [repoId, userId, now]);
  await db.run(`
    INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES ($1, $2, $3, 'Stripe', 'k1', 'src1', 'spec', 'Stripe: amount_paid changed', 'breaking', $4, '{}', '[]', $5)
  `, [driftId, repoId, userId, now, now]);

  const investigation = await beginInvestigation(db, { driftId, repoId, userId, startedAt: NOW });
  await finishInvestigation(db, investigation.id, {
    status: 'succeeded',
    classification: 'affected',
    confidence: 'high',
    summary: 'affected call site',
    impactedFiles: '["src/a.ts"]',
    decision: '{"classification":"affected"}',
    packetPath: '/tmp/packet.json',
    logPath: '/tmp/agent.log',
    runMeta: '{"agent":"test"}',
    verifiedLocations: '["src/a.ts"]',
    error: null,
    finishedAt: NOW,
  });
  const remediation = await beginRemediation(db, {
    driftId,
    investigationId: investigation.id,
    repoId,
    userId,
    agentCmd: 'agent-test',
    runMeta: '{"mode":"runner"}',
  });

  const config = loadConfig({
    DRIFTLOCK_SECRET: 'callback-regression-secret',
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
  });
  assert.equal(config.autopilot, false);

  await createApiKey(db, { userId, name: 'callback-key', scopes: ['write'] });

  const server = await startServer(db, config.secret);
  return { db, remediationId: remediation.id, driftId, repoId, userId, secret: config.secret, base: server.base, stop: server.stop };
}

function remediationReport(proven: boolean): NonNullable<RunnerResult['report']> {
  return {
    proven,
    attested: proven,
    needsHumanReview: !proven,
    stopReason: proven ? 'proven' : 'gates_failed',
    rounds: [{ round: 1, testExit: 0, proof: null, note: 'tests passed' }],
    changedFiles: ['src/a.ts'],
    integrity: { preserved: true, missingTitles: [], addedTitles: [] },
    proof: {
      proven,
      gates: [
        { name: 'red', passed: proven, detail: 'base failed' },
        { name: 'green', passed: proven, detail: 'fix passed' },
        { name: 'conformance', passed: proven, detail: 'contract reads remain' },
      ],
    },
    unverified: proven ? [] : ['proof gates did not pass'],
    agentProof: null,
    proofMode: 'deterministic',
  };
}

function runnerResult(jobId: string, overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    version: 1,
    jobId,
    status: 'succeeded',
    reason: null,
    report: remediationReport(true),
    branch: 'fix/amount-paid',
    patch: 'diff --git a/src/a.ts b/src/a.ts\n+fixed\n',
    changedFiles: ['src/a.ts'],
    files: [{ path: 'src/a.ts', content: 'fixed' }],
    prUrl: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
    ...overrides,
  };
}

async function seedDispatchJob(db: Database, userId: string, remediationId: string, jobId = 'job_runner_1'): Promise<string> {
  const now = nowIso();
  const payload = JSON.stringify({
    remediationId,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await db.run(`
    INSERT INTO jobs (id, user_id, type, status, payload, created_at, updated_at)
    VALUES ($1, $2, 'dispatch_runner', 'running', $3, $4, $5)
  `, [jobId, userId, payload, now, now]);
  return jobId;
}

async function startServer(db: Database, secret: string) {
  const config = loadConfig({
    DRIFTLOCK_SECRET: secret,
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
  });
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const base = `http://127.0.0.1:${addr.port}`;
  return {
    base,
    stop: async () => {
      try { server.closeAllConnections?.(); } catch {}
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function postCallback(base: string, jobId: string, token: string, result: RunnerResult) {
  const body = JSON.stringify(result);
  const signature = signWithToken(token, body);
  const res = await fetch(`${base}/api/runner/callback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-inifore-job': jobId,
      'x-inifore-signature': signature,
    },
    body,
  });
  return { status: res.status, bodyText: await res.text() };
}

async function createPrJobCount(db: Database): Promise<number> {
  const row = await db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'create_pr'");
  return Number(row?.n ?? 0);
}

async function createPrJobForDrift(db: Database, driftId: string) {
  return await db.all("SELECT * FROM jobs WHERE type = 'create_pr' AND dedupe_key = $1", [`pr:${driftId}`]);
}

test('valid proven runner callback enqueues create_pr even when autopilot is disabled', async () => {
  const h = await seedDb(await openTestDatabase());
  try {
    const jobId = await seedDispatchJob(h.db, h.userId, h.remediationId);
    const job = await getJob(h.db, jobId);
    assert.ok(job);
    const token = deriveJobToken(h.secret, jobId);
    const result = runnerResult(jobId);

    const res = await postCallback(h.base, jobId, token, result);
    assert.equal(res.status, 200, res.bodyText);
    const body = JSON.parse(res.bodyText);
    assert.equal(body.ok, true);
    assert.equal(body.proven, true);
    assert.equal(body.status, 'proven');

    const remediation = await getRemediationByIdForUser(h.db, h.remediationId, h.userId);
    assert.ok(remediation);
    assert.equal(remediation.status, 'proven');
    assert.equal(remediation.drift_id, h.driftId);
    assert.equal(remediation.diff, result.patch);
    assert.equal(remediation.changed_files, '["src/a.ts"]');
    const meta = JSON.parse(String(remediation.run_meta ?? '{}'));
    assert.equal(meta.runner?.branch, result.branch);
    assert.equal(meta.runner?.jobId, jobId);

    const repo = await getRepoRecordById(h.db, h.repoId);
    assert.ok(repo);
    assert.equal(repo.source, 'github');
    assert.ok(repo.installation_id);

    const prJobs = await createPrJobForDrift(h.db, h.driftId);
    assert.equal(prJobs.length, 1);
    assert.equal(JSON.parse(prJobs[0].payload).driftId, h.driftId);
    assert.equal(JSON.parse(prJobs[0].payload).remediationId, undefined);
    const prJob = await h.db.get("SELECT id, user_id, dedupe_key FROM jobs WHERE id = $1", [prJobs[0].id]);
    assert.equal(prJob.user_id, h.userId);
    assert.equal(prJob.dedupe_key, `pr:${h.driftId}`);
  } finally {
    await h.db.close();
  }
});

test('invalid callback signature is rejected and enqueues no PR job', async () => {
  const h = await seedDb(await openTestDatabase());
  try {
    const jobId = await seedDispatchJob(h.db, h.userId, h.remediationId);
    const token = deriveJobToken(h.secret, jobId);
    const result = runnerResult(jobId, { prUrl: null });
    const body = JSON.stringify(result);

    const res = await fetch(`${h.base}/api/runner/callback`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-inifore-job': jobId,
        'x-inifore-signature': 'sha256=deadbeef',
      },
      body,
    });
    assert.equal(res.status, 401, await res.text());

    const count = await createPrJobCount(h.db);
    assert.equal(count, 0);
    const remediation = await getRemediationByIdForUser(h.db, h.remediationId, h.userId);
    assert.equal(remediation.status, 'running');
  } finally {
    await h.db.close();
  }
});

test('unproven runner result does not enqueue a PR job', async () => {
  const h = await seedDb(await openTestDatabase());
  try {
    const jobId = await seedDispatchJob(h.db, h.userId, h.remediationId);
    const token = deriveJobToken(h.secret, jobId);
    const result = runnerResult(jobId, {
      status: 'not_proven',
      report: remediationReport(false),
      prUrl: null,
    });

    const res = await postCallback(h.base, jobId, token, result);
    assert.equal(res.status, 200, res.bodyText);
    const body = JSON.parse(res.bodyText);
    assert.equal(body.ok, true);
    assert.equal(body.proven, false);
    assert.equal(body.status, 'not_proven');

    const count = await createPrJobCount(h.db);
    assert.equal(count, 0);
    const remediation = await getRemediationByIdForUser(h.db, h.remediationId, h.userId);
    assert.equal(remediation.status, 'not_proven');
  } finally {
    await h.db.close();
  }
});

test('duplicate proven callbacks do not duplicate create_pr jobs', async () => {
  const h = await seedDb(await openTestDatabase());
  try {
    const jobId = await seedDispatchJob(h.db, h.userId, h.remediationId);
    const token = deriveJobToken(h.secret, jobId);
    const result = runnerResult(jobId);

    const first = await postCallback(h.base, jobId, token, result);
    assert.equal(first.status, 200, first.bodyText);
    const firstBody = JSON.parse(first.bodyText);
    assert.equal(firstBody.proven, true);

    const afterFirst = await createPrJobForDrift(h.db, h.driftId);
    assert.equal(afterFirst.length, 1);
    const firstJobId = afterFirst[0].id;

    const second = await postCallback(h.base, jobId, token, result);
    assert.equal(second.status, 200, second.bodyText);
    const secondBody = JSON.parse(second.bodyText);
    assert.equal(secondBody.proven, true);

    const afterSecond = await createPrJobForDrift(h.db, h.driftId);
    assert.equal(afterSecond.length, 1);
    assert.equal(afterSecond[0].id, firstJobId);

    const remediation = await getRemediationByIdForUser(h.db, h.remediationId, h.userId);
    assert.equal(remediation.status, 'proven');
  } finally {
    await h.db.close();
  }
});

test('callback targets the correct repository and remediation result', async () => {
  const h = await seedDb(await openTestDatabase());
  try {
    const jobId = await seedDispatchJob(h.db, h.userId, h.remediationId);
    const token = deriveJobToken(h.secret, jobId);
    const result = runnerResult(jobId);

    const res = await postCallback(h.base, jobId, token, result);
    assert.equal(res.status, 200, res.bodyText);

    const remediation = await getRemediationByIdForUser(h.db, h.remediationId, h.userId);
    assert.equal(remediation.repo_id, h.repoId);
    assert.equal(remediation.user_id, h.userId);
    assert.equal(remediation.status, 'proven');
    assert.equal(remediation.diff, result.patch);

    const prJobs = await createPrJobForDrift(h.db, h.driftId);
    assert.equal(prJobs.length, 1);
    const payload = JSON.parse(prJobs[0].payload);
    assert.equal(payload.driftId, h.driftId);

    const repo = await getRepoRecordById(h.db, h.repoId);
    assert.equal(repo.source, 'github');
    assert.ok(repo.installation_id);
  } finally {
    await h.db.close();
  }
});
