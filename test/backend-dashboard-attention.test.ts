import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { openTestDatabase } from './helpers/postgres.ts';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';

async function seed(db: Database): Promise<{ key1: string }> {
  const now = new Date().toISOString();
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'u1', now]);
  await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
    VALUES ('r1', 'u1', 'github', 'o', 'r', 'o/r', '/tmp/ws', 'main', TRUE, $1)`, [now]);

  const payload = (summary: string, path: string) => JSON.stringify({
    id: `Stripe:spec#${path}`, provider: 'Stripe', sourceId: 'Stripe:spec', sourceKind: 'spec', signal: 'spec',
    detectedAt: now, status: 'new', summary,
    before: { snapshotId: 's1', hash: 'h1', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    after: { snapshotId: 's2', hash: 'h2', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    drift: [{ source: 'Stripe:spec', kind: 'breaking', category: 'schema', path, before: 'string', after: null, detail: 'response property removed' }],
    citations: [],
  });
  const impacts = (path: string) => JSON.stringify([{
    event: { source: 'Stripe:spec', kind: 'breaking', category: 'schema', path, before: 'string', after: null, detail: 'response property removed' },
    contract: { file: 'src/api/users.ts', line: 12, source: 'property-access', provider: 'Stripe', target: 'https://api.stripe.com/v1/customers/1', snippet: 'body.username', fields: [] },
    field: { path: 'username', type: 'unknown', line: 12 }, confidence: 'exact',
  }]);

  async function insertDrift(id: string, summary: string, path: string) {
    await db.run(`INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
      VALUES ($1, 'r1', 'u1', 'Stripe', $2, 'Stripe:spec', 'spec', $3, 'breaking', $4, $5, $6, $4)`,
      [id, `k-${id}`, summary, now, payload(summary, path), impacts(path)]);
  }

  await insertDrift('d1', 'Stripe: 1 breaking', 'GET /v1/customers/{id} 200.username');
  await insertDrift('d2', 'Stripe: 1 breaking', 'GET /v1/other/{id} 200.username');
  // d2 is classified not_affected, so it must not appear in attention.
  await db.run(`INSERT INTO investigations (id, drift_id, repo_id, user_id, status, classification, confidence, summary, impacted_files, verified_locations, created_at)
    VALUES ('i2', 'd2', 'r1', 'u1', 'completed', 'not_affected', 'exact', 'no impact', '[]'::jsonb, '[]'::jsonb, $1)`, [now]);

  return {
    key1: (await createApiKey(db, { userId: 'u1', name: 'owner', scopes: ['read'] })).rawKey,
  };
}

async function start() {
  const db = await openTestDatabase();
  const keys = await seed(db);
  const config = loadConfig({
    DRIFTLOCK_SECRET: 'backend-attention-test-secret',
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
  });
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => setImmediate(resolve));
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

test('dashboard attention uses the attention filter, not the default change list', async () => {
  const h = await start();
  try {
    const dashboard = await (await fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(dashboard.attention.length, 1);
    assert.equal(dashboard.attention[0].id, 'd1');

    const all = await (await fetch(`${h.base}/api/v1/changes?limit=50`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(all.items.length, 2);

    const filtered = await (await fetch(`${h.base}/api/v1/changes?filter=attention&limit=50`, { headers: { authorization: `Bearer ${h.key1}` } })).json();
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0].id, 'd1');
  } finally { await h.stop(); }
});
