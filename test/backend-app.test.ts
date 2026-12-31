import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { frontendSource } from './helpers/frontend-source.ts';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { createSession, csrfFor, ensureLocalUser, SESSION_COOKIE } from '../be/src/backend/auth.ts';
import { openTestDatabase } from './helpers/postgres.ts';

interface Ctx {
  server: Server;
  base: string;
  db: Database;
  config: ReturnType<typeof loadConfig>;
  stop: () => Promise<void>;
}

async function listenOnEphemeralPort(handler: (req: never, res: never) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(handler as never);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  return { server, port: address.port };
}

async function startApp(): Promise<Ctx> {
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-backend-'));
  const probe = await listenOnEphemeralPort(() => undefined);
  const port = probe.port;
  await new Promise<void>((resolve) => probe.server.close(() => resolve()));

  const config = loadConfig({
    PORT: String(port),
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: 'integration-test-secret',
    DRIFTLOCK_DATA_DIR: dataDir,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
  });
  const db = await openTestDatabase();
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    server,
    base,
    db,
    config,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

test('backend app: auth gating, CSRF, isolation and security headers', async (t) => {
  const ctx = await startApp();
  t.after(async () => { await ctx.stop(); });

  await t.test('anonymous API requests return 401 JSON, not a page redirect', async () => {
    const dash = await fetch(`${ctx.base}/api/v1/dashboard`);
    assert.equal(dash.status, 401);
    assert.deepEqual(await dash.json(), { error: 'authentication required' });

    const api = await fetch(`${ctx.base}/api/jobs/unknown`);
    assert.equal(api.status, 401);
    assert.deepEqual(await api.json(), { error: 'authentication required' });
  });

  await t.test('the standalone frontend offers GitHub sign-in and loads no external scripts', async () => {
    const html = await frontendSource();
    assert.match(html, /Sign in with GitHub/);
    assert.match(html, /Merging stays a human action/);
    assert.doesNotMatch(html, /<script src=/);
    assert.match(html, /\/api\/v1\/auth\/github/);
  });

  await t.test('a wrong bearer token is a 401 and issues no session', async () => {
    const wrong = await fetch(`${ctx.base}/api/v1/auth/me`, { headers: { authorization: 'Bearer dl_live_nope' } });
    assert.equal(wrong.status, 401);
    const setCookie = wrong.headers.getSetCookie?.() ?? [];
    assert.equal(setCookie.some((v) => v.startsWith(`${SESSION_COOKIE}=`)), false);
  });

  const user = await ensureLocalUser(ctx.db);
  const session = await createSession(ctx.db, user.id);
  const cookie = `${SESSION_COOKIE}=${session.token}`;
  const csrf = csrfFor(ctx.config.secret, session.session.id);

  await t.test('the dashboard API returns real empty state, not seeded incidents', async () => {
    const response = await fetch(`${ctx.base}/api/v1/dashboard`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.counts.repositories, 0);
    assert.deepEqual(body.repos, []);
    assert.deepEqual(body.attention, []);
  });

  await t.test('a cookie write without a CSRF token is rejected', async () => {
    const response = await fetch(`${ctx.base}/api/v1/repos/local`, {
      method: 'POST',
      headers: {
        cookie,
        origin: ctx.base,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ path: '/tmp' }),
    });
    assert.equal(response.status, 403);
  });

  await t.test('a cross-origin write is rejected even with a CSRF token', async () => {
    const response = await fetch(`${ctx.base}/api/v1/repos/local`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-csrf-token': csrf,
      },
      body: JSON.stringify({ path: '/tmp' }),
    });
    assert.equal(response.status, 403);
  });

  await t.test('another account cannot read a repository or artifact by id', async () => {
    const now = new Date().toISOString();
    await ctx.db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['usr_other', 'other', now]);
    await ctx.db.run(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES ($1, $2, 'local', 'local', 'secret', 'secret', '/tmp/secret', $3)
    `, ['repo_secret', 'usr_other', now]);

    const response = await fetch(`${ctx.base}/api/v1/repos/repo_secret`, { headers: { cookie } });
    assert.equal(response.status, 404);

    const unknownArtifact = await fetch(`${ctx.base}/api/v1/changes/unknown/artifacts/passwd`, { headers: { cookie } });
    assert.equal(unknownArtifact.status, 404);
  });

  await t.test('the webhook endpoint refuses deliveries when no secret is configured', async () => {
    const response = await fetch(`${ctx.base}/webhooks/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': 'd1' },
      body: '{}',
    });
    assert.equal(response.status, 503);
  });

  await t.test('every response carries the security headers', async () => {
    const response = await fetch(`${ctx.base}/healthz`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.match(String(response.headers.get('content-security-policy')), /default-src 'self'/);
    assert.match(String(response.headers.get('content-security-policy')), /frame-ancestors 'none'/);
    const body = await response.json() as { ok: boolean; githubApp: boolean };
    assert.equal(body.ok, true);
    assert.equal(body.githubApp, false);
  });
});

after(() => {
  // Individual tests close their own servers; this keeps node:test quiet if one throws early.
});
