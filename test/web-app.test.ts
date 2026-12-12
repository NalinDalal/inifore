import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../src/web/app.ts';
import { loadConfig } from '../src/web/config.ts';
import { openDatabase } from '../src/web/db.ts';
import { ensureLocalUser, createSession, csrfFor, SESSION_COOKIE } from '../src/web/auth.ts';

interface Ctx {
  server: Server;
  base: string;
  db: ReturnType<typeof openDatabase>;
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
  const dataDir = await mkdtemp(join(tmpdir(), 'driftlock-web-'));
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
    DRIFTLOCK_BOOTSTRAP_TOKEN: 'bootstrap-token',
  });
  const db = openDatabase(':memory:');
  const server = createServer(createApp({ db, config }));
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
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

function cookieFrom(response: Response): string | null {
  const header = response.headers.getSetCookie?.() ?? [];
  const session = header.find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  if (!session) return null;
  return session.split(';')[0] ?? null;
}

test('web app: login gating, CSRF, isolation and security headers', async (t) => {
  const ctx = await startApp();
  t.after(async () => { await ctx.stop(); });

  await t.test('anonymous requests are redirected while the job API returns 401', async () => {
    const page = await fetch(`${ctx.base}/`, { redirect: 'manual' });
    assert.equal(page.status, 303);
    assert.equal(page.headers.get('location'), '/login?next=%2F');

    const api = await fetch(`${ctx.base}/api/jobs/unknown`);
    assert.equal(api.status, 401);
    assert.deepEqual(await api.json(), { error: 'authentication required' });
  });

  await t.test('the login page offers the local operator flow only when enabled', async () => {
    const response = await fetch(`${ctx.base}/login`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Continue as local operator/);
    assert.match(html, /never merges or deploys/);
    assert.doesNotMatch(html, /<script/i);
  });

  await t.test('a bootstrap token is one-way auth and a wrong token is a 404', async () => {
    const wrong = await fetch(`${ctx.base}/auth/bootstrap?token=nope`, { redirect: 'manual' });
    assert.equal(wrong.status, 404);
    assert.equal(cookieFrom(wrong), null);

    const right = await fetch(`${ctx.base}/auth/bootstrap?token=bootstrap-token`, { redirect: 'manual' });
    assert.equal(right.status, 303);
    assert.ok(cookieFrom(right));
  });

  const cookie = (() => {
    const user = ensureLocalUser(ctx.db);
    const session = createSession(ctx.db, user.id);
    return `${SESSION_COOKIE}=${session.token}`;
  })();
  const csrf = (() => {
    const row = ctx.db.prepare('SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1').get();
    return csrfFor(ctx.config.secret, String(row?.id));
  })();

  await t.test('the dashboard renders real empty states, not seeded incidents', async () => {
    const response = await fetch(`${ctx.base}/`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Overview/);
    assert.match(html, /No repositories connected/i);
    assert.doesNotMatch(html, /amount_paid/);
  });

  await t.test('a form post without a CSRF token is rejected', async () => {
    const response = await fetch(`${ctx.base}/repos/local`, {
      method: 'POST',
      headers: {
        cookie,
        origin: ctx.base,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ path: '/tmp' }).toString(),
      redirect: 'manual',
    });
    assert.equal(response.status, 403);
  });

  await t.test('a cross-origin form post is rejected even with a CSRF token', async () => {
    const response = await fetch(`${ctx.base}/repos/local`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ _csrf: csrf, path: '/tmp' }).toString(),
      redirect: 'manual',
    });
    assert.equal(response.status, 403);
  });

  await t.test('another account cannot read a repository by id', async () => {
    const now = new Date().toISOString();
    ctx.db.prepare('INSERT INTO users (id, login, created_at) VALUES (?, ?, ?)').run('usr_other', 'other', now);
    ctx.db.prepare(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES (?, ?, 'local', 'local', 'secret', 'secret', '/tmp/secret', ?)
    `).run('repo_secret', 'usr_other', now);

    const response = await fetch(`${ctx.base}/repos/repo_secret`, { headers: { cookie }, redirect: 'manual' });
    assert.equal(response.status, 404);

    const unknownArtifact = await fetch(`${ctx.base}/changes/unknown/artifact/../../etc/passwd`, {
      headers: { cookie },
      redirect: 'manual',
    });
    assert.equal(unknownArtifact.status, 404);
  });

  await t.test('the webhook endpoint refuses unsigned deliveries', async () => {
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
