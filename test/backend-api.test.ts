import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { openTestDatabase } from './helpers/postgres.ts';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';

async function seed(db: Database): Promise<{ key1: string; key2: string; writeKey: string }> {
  const now = new Date().toISOString();
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'u1', now]);
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u2', 'u2', now]);
  await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
    VALUES ('r1', 'u1', 'github', 'o', 'r', 'o/r', '/tmp/ws', 'main', TRUE, $1)`, [now]);
  const payload = JSON.stringify({
    id: 'Stripe:spec#old..new', provider: 'Stripe', sourceId: 'Stripe:spec', sourceKind: 'spec', signal: 'spec',
    detectedAt: now, status: 'new', summary: 'Stripe: 1 breaking',
    before: { snapshotId: 's1', hash: 'h1', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    after: { snapshotId: 's2', hash: 'h2', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    drift: [{ source: 'Stripe:spec', kind: 'breaking', category: 'schema', path: 'GET /v1/customers/{id} 200.username', before: 'string', after: null, detail: 'response property removed' }],
    citations: [],
  });
  const impacts = JSON.stringify([{
    event: { source: 'Stripe:spec', kind: 'breaking', category: 'schema', path: 'GET /v1/customers/{id} 200.username', before: 'string', after: null, detail: 'response property removed' },
    contract: { file: 'src/api/users.ts', line: 12, source: 'property-access', provider: 'Stripe', target: 'https://api.stripe.com/v1/customers/1', snippet: 'body.username', fields: [] },
    field: { path: 'username', type: 'unknown', line: 12 }, confidence: 'exact',
  }]);
  await db.run(`INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES ('d1', 'r1', 'u1', 'Stripe', 'k1', 'Stripe:spec', 'spec', 'Stripe: 1 breaking', 'breaking', $1, $2, $3, $4)`,
    [now, payload, impacts, now]);
  return {
    key1: (await createApiKey(db, { userId: 'u1', name: 'owner', scopes: ['read'] })).rawKey,
    key2: (await createApiKey(db, { userId: 'u2', name: 'other', scopes: ['read'] })).rawKey,
    writeKey: (await createApiKey(db, { userId: 'u1', name: 'writer', scopes: ['write'] })).rawKey,
    otherWriteKey: (await createApiKey(db, { userId: 'u2', name: 'other-writer', scopes: ['write'] })).rawKey,
  };
}

async function start() {
  const db = await openTestDatabase();
  const keys = await seed(db);
  const config = loadConfig({
    DRIFTLOCK_SECRET: 'backend-api-test-secret',
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
  });
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return {
    base: `http://127.0.0.1:${addr.port}`,
    db,
    ...keys,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    },
  };
}

test('backend health is public and identifies the API version', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/healthz`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'inifore-backend');
    assert.equal(body.apiVersion, 1);
    assert.equal(body.localReposEnabled, false);
    assert.equal(body.localAuthEnabled, false);
  } finally { await h.stop(); }
});

test('backend repos/available is not shadowed by the repository id route', async () => {
  const h = await start();
  try {
    assert.equal((await fetch(`${h.base}/api/v1/repos/available`)).status, 401);
    const res = await fetch(`${h.base}/api/v1/repos/available`, { headers: { authorization: `Bearer ${h.key1}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.githubReady, false);
    assert.deepEqual(body.installations, []);
    assert.deepEqual(body.repos, []);
  } finally { await h.stop(); }
});

test('backend dashboard requires auth and scopes data to the key owner', async () => {
  const h = await start();
  try {
    assert.equal((await fetch(`${h.base}/api/v1/dashboard`)).status, 401);
    const mine = await (await fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(mine.repos.length, 1);
    assert.equal(mine.repos[0].fullName, 'o/r');
    assert.equal(mine.repos[0].workspace, undefined);
    assert.equal(mine.attention[0].headline, 'GET /v1/customers/{id}');
    assert.equal(mine.attention[0].impactCount, 1);
    const other = await (await fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.key2}` } })).json();
    assert.equal(other.repos.length, 0);
    assert.equal(other.attention.length, 0);
    assert.deepEqual(mine.automation, { autoSyncMs: 0, autopilot: false, localReposEnabled: false });
  } finally { await h.stop(); }
});

test('backend repo detail exposes discovery summary and active job without internal paths', async () => {
  const h = await start();
  try {
    const now = new Date().toISOString();
    await h.db.run('INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES ($1, $2, $3, $4)', [
      'r1', 'discovery-status', JSON.stringify({
        at: now,
        providers: ['Stripe'],
        selected: [{ provider: 'Stripe', kind: 'changelog', label: 'changelog', resolution: 'floating', origin: 'registry', url: 'https://stripe.com/docs/changelog', version: null }],
        unresolved: [{ provider: 'Acme', reason: 'no automatic source' }],
        warnings: ['version not pinned'],
      }), now,
    ]);
    await h.db.run(`INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, created_at, updated_at)
      VALUES ('job_active', 'u1', 'sync_repo', 'running', 50, 'scanning', $1, 1, 3, $2, $3)`, [JSON.stringify({ repoId: 'r1' }), now, now]);
    const res = await fetch(`${h.base}/api/v1/repos/r1`, { headers: { authorization: `Bearer ${h.key1}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.discovery.providers, ['Stripe']);
    assert.equal(body.discovery.selected[0].provider, 'Stripe');
    assert.equal(body.discovery.unresolved[0].provider, 'Acme');
    assert.equal(body.discovery.warnings[0], 'version not pinned');
    assert.equal(body.activeJob.id, 'job_active');
    assert.equal(body.activeJob.status, 'running');
    assert.equal(JSON.stringify(body).includes('/tmp/ws'), false);
  } finally { await h.stop(); }
});

test('backend change detail separates deterministic impacts from AI investigation', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/changes/d1`, { headers: { authorization: `Bearer ${h.key1}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.deterministic.impacts[0].file, 'src/api/users.ts');
    assert.equal(body.deterministic.impacts[0].line, 12);
    assert.equal(body.agentConfigured, false);
    assert.equal(body.activeJob, null);
    assert.equal(body.ai.investigation, null);
    assert.equal(body.remediation, null);
    assert.equal(body.pullRequest, null);
    const foreign = await fetch(`${h.base}/api/v1/changes/d1`, { headers: { authorization: `Bearer ${h.key2}` } });
    assert.equal(foreign.status, 404);
  } finally { await h.stop(); }
});

test('backend write endpoints enforce scope and state gates', async () => {
  const h = await start();
  try {
    const write = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.key1}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(write.status, 403); // read-scope key cannot write

    const investigate = await fetch(`${h.base}/api/v1/changes/d1/investigate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.key1}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(investigate.status, 403);

    const badRepo = await fetch(`${h.base}/api/v1/repos`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.key1}`, 'content-type': 'application/json' },
      body: JSON.stringify({ owner: 'bad owner!', name: 'x' }),
    });
    assert.equal(badRepo.status, 403);

    const me = await (await fetch(`${h.base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(me.user.login, 'u1');
    assert.equal(me.via, 'api-key');
  } finally { await h.stop(); }
});

test('backend write-scope key can queue a sync job', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.ok(body.jobId);
    const job = await (await fetch(`${h.base}/api/v1/jobs/${body.jobId}`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(job.id, body.jobId);
    assert.equal(job.type, 'sync_repo');

    const investigate = await fetch(`${h.base}/api/v1/changes/d1/investigate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(investigate.status, 409); // no AI provider configured in this harness
  } finally { await h.stop(); }
});

test('backend SSE sends an initial jobs snapshot', async () => {
  const h = await start();
  const controller = new AbortController();
  try {
    const res = await fetch(`${h.base}/api/v1/events`, {
      headers: { authorization: `Bearer ${h.key1}`, accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body!.getReader();
    const first = await reader.read();
    const text = new TextDecoder().decode(first.value ?? new Uint8Array());
    assert.match(text, /event: snapshot/);
    controller.abort();
  } finally {
    controller.abort();
    await h.stop();
  }
});

test('backend allows CORS preflight only from the dev frontend origin', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/dashboard`, {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:5173', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
    assert.match(res.headers.get('access-control-allow-methods') ?? '', /DELETE/);
    assert.match(res.headers.get('access-control-allow-headers') ?? '', /X-CSRF-Token/i);
    const evil = await fetch(`${h.base}/api/v1/dashboard`, {
      method: 'OPTIONS',
      headers: { origin: 'http://evil.example.com', 'access-control-request-method': 'GET' },
    });
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
  } finally { await h.stop(); }
});

test('backend scan requires a valid API key', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repository: 'o/r' }) });
    assert.equal(res.status, 401);
  } finally { await h.stop(); }
});

test('backend scan rejects a repository not owned by the key owner', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/scan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.otherWriteKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ repository: 'o/r' }),
    });
    assert.equal(res.status, 404);
  } finally { await h.stop(); }
});

test('backend scan rejects a missing repository', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/scan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ repository: 'missing/repo' }),
    });
    assert.equal(res.status, 404);
  } finally { await h.stop(); }
});

test('backend scan queues sync for an owned repository', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/scan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ repository: 'o/r' }),
    });
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.queued, true);
  } finally { await h.stop(); }
});
