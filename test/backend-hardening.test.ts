import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { openTestDatabase } from './helpers/postgres.ts';
import { createApiKey, revokeApiKey } from '../be/src/backend/ai/credentials.ts';
import { createSession, SESSION_COOKIE } from '../be/src/backend/auth.ts';
import { encryptSecret, hashToken } from '../be/src/backend/crypto.ts';

const CLIENT_SECRET = 'oauth-client-secret-value';
const SERVER_SECRET = 'hardening-server-secret';

async function start(extraEnv: Record<string, string | undefined> = {}) {
  const db = await openTestDatabase();
  const now = new Date().toISOString();
  await db.run('INSERT INTO users (id, login, oauth_token, created_at) VALUES ($1, $2, $3, $4)', ['u1', 'u1', encryptSecret(SERVER_SECRET, 'ghu_secretvalue123'), now]);
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u2', 'u2', now]);
  await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
    VALUES ('r1', 'u1', 'local', 'o', 'r', 'o/r', '/tmp/ws-secret-path', 'main', TRUE, $1)`, [now]);
  const readKey = (await createApiKey(db, { userId: 'u1', name: 'reader', scopes: ['read'] })).rawKey;
  const writeKey = (await createApiKey(db, { userId: 'u1', name: 'writer', scopes: ['write'] })).rawKey;
  const revoked = await createApiKey(db, { userId: 'u1', name: 'dead', scopes: ['write'] });
  await revokeApiKey(db, 'u1', revoked.id);
  const session = await createSession(db, 'u1');
  const expired = await createSession(db, 'u1');
  await db.run('UPDATE sessions SET expires_at = $1 WHERE id = $2', [new Date(Date.now() - 1000).toISOString(), expired.session.id]);

  const config = loadConfig({
    DRIFTLOCK_SECRET: SERVER_SECRET,
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    GITHUB_APP_ID: '1',
    GITHUB_APP_SLUG: 'hardening-app',
    GITHUB_APP_PRIVATE_KEY: 'dummy-key',
    GITHUB_CLIENT_ID: 'test-client-id',
    GITHUB_CLIENT_SECRET: CLIENT_SECRET,
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
    ...extraEnv,
  });
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return {
    db,
    base: `http://127.0.0.1:${addr.port}`,
    readKey, writeKey, revokedKey: revoked.rawKey,
    sessionCookie: `${SESSION_COOKIE}=${session.token}`,
    expiredCookie: `${SESSION_COOKIE}=${expired.token}`,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    },
  };
}

test('config: defaults use backend port 3000 and frontend dev port 5173', () => {
  const config = loadConfig({ HOST: '127.0.0.1' });
  assert.equal(config.port, 3000);
  assert.equal(config.publicUrl, 'http://127.0.0.1:3000');
  assert.equal(config.frontendUrl, 'http://127.0.0.1:5173');
});

test('auth: expired session and revoked API key are rejected, scopes enforced', async () => {
  const h = await start();
  try {
    assert.equal((await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: h.expiredCookie } })).status, 401);
    assert.equal((await fetch(`${h.base}/api/v1/auth/me`, { headers: { authorization: `Bearer ${h.revokedKey}` } })).status, 401);
    assert.equal((await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST', headers: { authorization: `Bearer ${h.readKey}`, 'content-type': 'application/json' }, body: '{}',
    })).status, 403);
    assert.equal((await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: h.sessionCookie } })).status, 200);
    // Concurrent independent clients both succeed.
    const [a, b] = await Promise.all([
      fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.readKey}` } }),
      fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.writeKey}` } }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
  } finally { await h.stop(); }
});

test('auth: cookie writes require CSRF, logout ends the session', async () => {
  const h = await start();
  try {
    const noCsrf = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST', headers: { cookie: h.sessionCookie, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(noCsrf.status, 403);

    const me = await (await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: h.sessionCookie } })).json();
    assert.ok(me.csrfToken, 'session clients receive a CSRF token');
    const withCsrf = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST',
      headers: { cookie: h.sessionCookie, 'content-type': 'application/json', 'x-csrf-token': me.csrfToken },
      body: '{}',
    });
    assert.equal(withCsrf.status, 202);

    const logout = await fetch(`${h.base}/api/v1/auth/logout`, {
      method: 'POST', headers: { cookie: h.sessionCookie, 'x-csrf-token': me.csrfToken },
    });
    assert.equal(logout.status, 200);
    assert.equal((await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: h.sessionCookie } })).status, 401);
  } finally { await h.stop(); }
});

test('auth: API responses never expose secrets, tokens, or server paths', async () => {
  const h = await start();
  try {
    const dash = await (await fetch(`${h.base}/api/v1/dashboard`, { headers: { authorization: `Bearer ${h.writeKey}` } })).text();
    for (const forbidden of [CLIENT_SECRET, SERVER_SECRET, 'ghu_secretvalue123', '/tmp/ws-secret-path']) {
      assert.equal(dash.includes(forbidden), false, `dashboard leaked ${forbidden.slice(0, 12)}`);
    }
    const settings = await (await fetch(`${h.base}/api/v1/settings`, { headers: { authorization: `Bearer ${h.writeKey}` } })).text();
    assert.equal(settings.includes(CLIENT_SECRET), false);
    assert.equal(settings.includes(SERVER_SECRET), false);
  } finally { await h.stop(); }
});

test('auth: local login and scripted bootstrap are opt-in and origin-guarded', async () => {
  const off = await start();
  try {
    assert.equal((await fetch(`${off.base}/api/v1/auth/local`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${off.base}/api/v1/auth/bootstrap?token=x`)).status, 404);
    const health = await (await fetch(`${off.base}/api/v1/healthz`)).json();
    assert.equal(health.localAuthEnabled, false);
  } finally { await off.stop(); }

  const on = await start({ INIFORE_ALLOW_LOCAL_AUTH: '1', INIFORE_BOOTSTRAP_TOKEN: 'boot-token' });
  try {
    const health = await (await fetch(`${on.base}/api/v1/healthz`)).json();
    assert.equal(health.localAuthEnabled, true);
    const evil = await fetch(`${on.base}/api/v1/auth/local`, { method: 'POST', headers: { origin: 'https://evil.example' } });
    assert.equal(evil.status, 403);
    const local = await fetch(`${on.base}/api/v1/auth/local`, { method: 'POST', headers: { origin: 'http://127.0.0.1:5173' } });
    assert.equal(local.status, 200);
    const cookie = (local.headers.getSetCookie() ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(cookie, 'local login sets a session cookie');
    const me = await (await fetch(`${on.base}/api/v1/auth/me`, { headers: { cookie: cookie.split(';')[0] } })).json();
    assert.equal(me.user.login, 'local-operator');
    assert.ok(me.csrfToken);

    assert.equal((await fetch(`${on.base}/api/v1/auth/bootstrap?token=wrong`, { redirect: 'manual' })).status, 404);
    const boot = await fetch(`${on.base}/api/v1/auth/bootstrap?token=boot-token&next=/%23/repos`, { redirect: 'manual' });
    assert.equal(boot.status, 303);
    assert.equal(boot.headers.get('location'), 'http://127.0.0.1:5173/#/repos');
    assert.ok((boot.headers.getSetCookie() ?? []).some((c) => c.startsWith(`${SESSION_COOKIE}=`)));
  } finally { await on.stop(); }

  // Production never enables the development login switches, even if flags leak into the env.
  const prod = loadConfig({ NODE_ENV: 'production', INIFORE_SECRET: 'x'.repeat(32), INIFORE_ALLOW_LOCAL_AUTH: '1', INIFORE_ALLOW_LOCAL_REPOS: '1' });
  assert.equal(prod.allowLocalAuth, false);
  assert.equal(prod.allowLocalRepos, false);
});

test('auth: cookie writes from the configured frontend origin pass origin check; others are rejected', async () => {
  const h = await start({ INIFORE_FRONTEND_URL: 'http://127.0.0.1:5173' });
  try {
    const me = await (await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: h.sessionCookie } })).json();
    const evil = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST',
      headers: { cookie: h.sessionCookie, 'content-type': 'application/json', 'x-csrf-token': me.csrfToken, origin: 'https://evil.example' },
      body: '{}',
    });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    const ok = await fetch(`${h.base}/api/v1/repos/r1/sync`, {
      method: 'POST',
      headers: { cookie: h.sessionCookie, 'content-type': 'application/json', 'x-csrf-token': me.csrfToken, origin: 'http://127.0.0.1:5173' },
      body: '{}',
    });
    assert.equal(ok.status, 202);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
  } finally { await h.stop(); }
});

test('settings: repository settings are sanitized and per-account agent overrides are local-only', async () => {
  const h = await start({ INIFORE_ALLOW_LOCAL_AUTH: '1' });
  try {
    const now = new Date().toISOString();
    await h.db.run(`UPDATE repos SET test_cmd = $1, agent_cmd = $2, agent_provider = $3, agent_model = $4, agent_timeout_ms = $5, max_rounds = $6, provider_override = $7 WHERE id = 'r1'`,
      ['npm test', 'opencode run --secret-token', 'openai', 'gpt-test', 90000, 2, 'https://example.com/spec.json']);
    await h.db.run('INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES ($1, $2, $3, $4)',
      ['r1', 'agent_api_key', encryptSecret(SERVER_SECRET, 'sk-secret-key-value'), now]);
    const auth = { authorization: `Bearer ${h.writeKey}` };

    const detailText = await (await fetch(`${h.base}/api/v1/repos/r1`, { headers: auth })).text();
    assert.equal(detailText.includes('opencode run --secret-token'), false, 'stored agent command must not leak');
    assert.equal(detailText.includes('sk-secret-key-value'), false, 'stored agent key must not leak');
    const detail = JSON.parse(detailText);
    assert.equal(detail.settings.testCmd, 'npm test');
    assert.equal(detail.settings.agentProvider, 'openai');
    assert.equal(detail.settings.agentModel, 'gpt-test');
    assert.equal(detail.settings.agentTimeoutMs, 90000);
    assert.equal(detail.settings.maxRounds, 2);
    assert.equal(detail.settings.providerOverride, 'https://example.com/spec.json');
    assert.equal(detail.settings.hasAgentCmd, true);
    assert.equal(detail.settings.hasAgentApiKey, true);
    assert.equal(JSON.stringify(detail.repo.settings), JSON.stringify(detail.settings));

    const save = await fetch(`${h.base}/api/v1/settings/agent`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentCmd: 'local-agent --ok' }),
    });
    assert.equal(save.status, 200);
    assert.equal((await h.db.get('SELECT agent_cmd FROM user_settings WHERE user_id = $1', ['u1']) as { agent_cmd: string } | undefined)?.agent_cmd, 'local-agent --ok');
    const settings = await (await fetch(`${h.base}/api/v1/settings`, { headers: auth })).json();
    assert.equal(settings.agent.canEdit, true);
    assert.equal(settings.agent.hasOverride, true);
    assert.equal(settings.agent.serverConfigured, false);
    assert.equal(settings.automation.localReposEnabled, false);
    assert.equal(settings.automation.autopilot, false);
    assert.equal(typeof settings.automation.autoSyncMs, 'number');
    assert.equal(JSON.stringify(settings).includes('local-agent --ok'), false, 'override command must not leak');
    const bad = await fetch(`${h.base}/api/v1/settings/agent`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentCmd: 'bad\ncommand' }),
    });
    assert.equal(bad.status, 400);
  } finally { await h.stop(); }

  const off = await start();
  try {
    const res = await fetch(`${off.base}/api/v1/settings/agent`, {
      method: 'POST', headers: { authorization: `Bearer ${off.writeKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentCmd: 'x' }),
    });
    assert.equal(res.status, 403);
    const settings = await (await fetch(`${off.base}/api/v1/settings`, { headers: { authorization: `Bearer ${off.writeKey}` } })).json();
    assert.equal(settings.agent.canEdit, false);
    assert.equal(settings.agent.hasOverride, false);
  } finally { await off.stop(); }
});

test('repos: connect uses an explicit branch override and otherwise the GitHub default branch', async () => {
  const h = await start();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://api.github.com/user/installations') {
      return new Response(JSON.stringify({ installations: [{ id: 555, account: { login: 'o', type: 'User' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://api.github.com/user/installations/555/repositories')) {
      return new Response(JSON.stringify({ repositories: [
        { name: 'rnew', full_name: 'o/rnew', owner: { login: 'o' }, default_branch: 'main', private: true },
        { name: 'rnew2', full_name: 'o/rnew2', owner: { login: 'o' }, default_branch: 'develop', private: true },
      ] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const override = await fetch(`${h.base}/api/v1/repos`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ owner: 'o', name: 'rnew', defaultBranch: 'proof-branch' }),
    });
    assert.equal(override.status, 201);
    const row = await h.db.get("SELECT default_branch, source FROM repos WHERE full_name = $1", ['o/rnew']) as { default_branch: string; source: string };
    assert.equal(row.source, 'github');
    assert.equal(row.default_branch, 'proof-branch');

    const fallback = await fetch(`${h.base}/api/v1/repos`, {
      method: 'POST',
      headers: { authorization: `Bearer ${h.writeKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ owner: 'o', name: 'rnew2' }),
    });
    assert.equal(fallback.status, 201);
    const row2 = await h.db.get("SELECT default_branch FROM repos WHERE full_name = $1", ['o/rnew2']) as { default_branch: string };
    assert.equal(row2.default_branch, 'develop');
  } finally {
    globalThis.fetch = realFetch;
    await h.stop();
  }
});

test('oauth: state mismatch is rejected without issuing a session', async () => {
  const h = await start();
  try {
    const res = await fetch(`${h.base}/api/v1/auth/github/callback?state=wrong&code=x`, {
      headers: { cookie: 'dl_oauth_state=expected-state' },
      redirect: 'manual',
    });
    assert.equal(res.status, 303);
    const location = res.headers.get('location') ?? '';
    assert.match(location, /\/login\?error=/);
    assert.equal(location.includes(CLIENT_SECRET), false);
    assert.equal((res.headers.getSetCookie() ?? []).some((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.startsWith(`${SESSION_COOKIE}=;`)), false);
  } finally { await h.stop(); }
});

test('oauth: full backend-owned login flow with mocked GitHub endpoints', async () => {
  const h = await start();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === 'https://github.com/login/oauth/access_token') {
      return new Response(JSON.stringify({ access_token: 'ghu_mocked_oauth_token' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url === 'https://api.github.com/user') {
      return new Response(JSON.stringify({ id: 4242, login: 'octo', name: 'Octo', email: null, avatar_url: null }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const startRes = await fetch(`${h.base}/api/v1/auth/github?next=/`, { redirect: 'manual' });
    assert.equal(startRes.status, 303);
    const authorizeUrl = new URL(startRes.headers.get('location') ?? '');
    assert.equal(authorizeUrl.origin + authorizeUrl.pathname, 'https://github.com/login/oauth/authorize');
    const state = authorizeUrl.searchParams.get('state');
    assert.ok(state);
    const stateCookie = (startRes.headers.getSetCookie() ?? []).find((c) => c.startsWith('dl_oauth_state='));
    assert.ok(stateCookie);

    const cb = await fetch(`${h.base}/api/v1/auth/github/callback?state=${encodeURIComponent(state)}&code=testcode`, {
      headers: { cookie: stateCookie.split(';')[0] },
      redirect: 'manual',
    });
    assert.equal(cb.status, 303);
    assert.match(cb.headers.get('location') ?? '', /127\.0\.0\.1:5173\/$/);
    const sessionCookie = (cb.headers.getSetCookie() ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(sessionCookie, 'callback must set the session cookie');
    assert.match(sessionCookie, /HttpOnly/i);

    const me = await (await fetch(`${h.base}/api/v1/auth/me`, { headers: { cookie: sessionCookie.split(';')[0] } })).json();
    assert.equal(me.user.login, 'octo');
    assert.equal(me.user.id.includes('usr_'), true);
  } finally {
    globalThis.fetch = realFetch;
    await h.stop();
  }
  void hashToken;
});
