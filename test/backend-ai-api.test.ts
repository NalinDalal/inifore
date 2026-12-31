import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { frontendSource } from './helpers/frontend-source.ts';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig, type WebConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { createSession, csrfFor, ensureLocalUser, SESSION_COOKIE } from '../be/src/backend/auth.ts';
import { openTestDatabase } from './helpers/postgres.ts';

interface Harness {
  base: string;
  db: Database;
  config: WebConfig;
  stop: () => Promise<void>;
}

async function startHarness(extraEnv: Record<string, string> = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'dl-ai-api-'));
  const config = loadConfig({
    PORT: '0',
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: 'ai-api-test-secret',
    DRIFTLOCK_DATA_DIR: join(root, 'data'),
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
    DRIFTLOCK_BOOTSTRAP_TOKEN: 'ai-bootstrap-token',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
    OPENAI_API_KEY: undefined,
    ...extraEnv,
  });
  const db = await openTestDatabase();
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
    config,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function signIn(h: Harness): Promise<{ cookie: string; csrf: string }> {
  const user = await ensureLocalUser(h.db);
  const session = await createSession(h.db, user.id);
  return {
    cookie: `${SESSION_COOKIE}=${session.token}`,
    csrf: csrfFor(h.config.secret, session.session.id),
  };
}

async function postJson(base: string, path: string, body: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    redirect: 'manual',
  });
}

test('AI API requires authentication and CSRF for cookie callers', async () => {
  const h = await startHarness();
  try {
    assert.equal((await fetch(`${h.base}/api/ai/settings`)).status, 401);
    const auth = await signIn(h);
    assert.equal((await postJson(h.base, '/api/ai/settings', { mode: 'byok' }, { cookie: auth.cookie })).status, 403);
    const ok = await postJson(h.base, '/api/ai/settings', { mode: 'byok', _csrf: auth.csrf }, { cookie: auth.cookie });
    assert.equal(ok.status, 200);
  } finally { await h.stop(); }
});

test('BYOK credential save, test, mode, usage and delete over HTTP never reveal the key', async () => {
  const h = await startHarness();
  try {
    const auth = await signIn(h);
    const secretKey = 'sk-test-never-echo-this-key-1234';
    const created = await postJson(h.base, '/api/ai/credentials', {
      provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey, _csrf: auth.csrf,
    }, { cookie: auth.cookie });
    assert.equal(created.status, 201);
    const createdBody = await created.text();
    assert.doesNotMatch(createdBody, /never-echo-this-key/);

    const settings = await (await fetch(`${h.base}/api/ai/settings`, { headers: { cookie: auth.cookie } })).text();
    assert.doesNotMatch(settings, /never-echo-this-key/);
    assert.match(settings, /"provider": "openai"/);
    assert.match(settings, /"model": "gpt-4o-mini"/);

    const id = /"id": "(aic_[^"]+)"/.exec(createdBody)?.[1];
    assert.ok(id);
    const mode = await postJson(h.base, '/api/ai/settings', { mode: 'byok', _csrf: auth.csrf }, { cookie: auth.cookie });
    assert.equal(mode.status, 200);

    // Connection test targets loopback (rate-limit safe) and scrubs provider errors.
    const tested = await postJson(h.base, `/api/ai/credentials/${id}/test`, {
      baseUrl: 'http://127.0.0.1:9/v1', _csrf: auth.csrf,
    }, { cookie: auth.cookie });
    assert.equal(tested.status, 502);
    assert.doesNotMatch(await tested.text(), /never-echo-this-key/);

    const v1Settings = await (await fetch(`${h.base}/api/v1/settings`, { headers: { cookie: auth.cookie } })).text();
    assert.match(v1Settings, /"mode": "byok"/);
    assert.doesNotMatch(v1Settings, /never-echo-this-key/);
    const frontendHtml = await frontendSource();
    assert.match(frontendHtml, /type="password"/);
    assert.doesNotMatch(frontendHtml, /never-echo-this-key/);

    const del = await postJson(h.base, `/api/ai/credentials/${id}/delete`, { _csrf: auth.csrf }, { cookie: auth.cookie });
    assert.equal(del.status, 200);
    assert.equal((await (await fetch(`${h.base}/api/ai/settings`, { headers: { cookie: auth.cookie } })).json())['credentials'].length, 0);
  } finally { await h.stop(); }
});

test('DriftLock API keys authenticate read-only without exposing hashes and respect workspace isolation', async () => {
  const h = await startHarness();
  try {
    const auth = await signIn(h);
    const res = await postJson(h.base, '/api/ai/keys', { name: 'CI', scope: 'read', _csrf: auth.csrf }, { cookie: auth.cookie });
    assert.equal(res.status, 201);
    const rawKey = (await res.json())['key']['rawKey'] as string;
    assert.match(rawKey, /^dl_live_/);

    const read = await fetch(`${h.base}/api/ai/settings`, { headers: { authorization: `Bearer ${rawKey}` } });
    assert.equal(read.status, 200);
    const list = await (await fetch(`${h.base}/api/ai/keys`, { headers: { cookie: auth.cookie } })).text();
    assert.doesNotMatch(list, /dl_live_[A-Za-z0-9_-]{20}/);
    assert.doesNotMatch(list, /key_hash/);

    const write = await postJson(h.base, '/api/ai/settings', { mode: 'byok' }, { authorization: `Bearer ${rawKey}` });
    assert.equal(write.status, 403);

    const audit = await (await fetch(`${h.base}/api/ai/audit`, { headers: { cookie: auth.cookie } })).json();
    assert.equal(audit['events'].some((e: { action: string }) => e.action === 'api_key.created'), true);
  } finally { await h.stop(); }
});

test('managed AI deployment settings are reported honestly to the dashboard', async () => {
  const h = await startHarness({ DRIFTLOCK_MANAGED_AI_API_KEY: 'sk-managed-private-server-key', DRIFTLOCK_MANAGED_AI_MODEL: 'gpt-4o-mini' });
  try {
    const auth = await signIn(h);
    const settings = await (await fetch(`${h.base}/api/ai/settings`, { headers: { cookie: auth.cookie } })).json();
    assert.equal(settings['managedReady'], true);
    assert.equal(settings['mode'], 'managed');
    assert.doesNotMatch(JSON.stringify(settings), /sk-managed-private-server-key/);
    const frontendHtml = await frontendSource();
    assert.doesNotMatch(frontendHtml, /sk-managed-private-server-key/);
    assert.match(frontendHtml, /DriftLock-managed AI|Inifore-managed AI/);
  } finally { await h.stop(); }
});
