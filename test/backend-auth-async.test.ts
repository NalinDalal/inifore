import assert from 'node:assert/strict';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import {
  authFromRequest,
  createSession,
  csrfFor,
  destroySession,
  ensureLocalUser,
  oauthTokenFor,
  upsertGithubUser,
  userByLogin,
  userById,
} from '../be/src/backend/auth.ts';
import { encryptSecret } from '../be/src/backend/crypto.ts';
import { openTestDatabase } from './helpers/postgres.ts';

const SECRET = 'async-auth-secret';
const SESSION_COOKIE = 'dl_session';

function requestWithCookie(cookie?: string): IncomingMessage {
  const req = new IncomingMessage(new Socket());
  if (cookie) req.headers.cookie = cookie;
  return req;
}

function column(row: unknown, key: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, key) : undefined;
}

test('auth: async session creation, lookup, destruction, and expiry', async () => {
  const db = await openTestDatabase();
  try {
    const user = await ensureLocalUser(db);
    assert.equal(user.login, 'local-operator');

    const session = await createSession(db, user.id);
    assert.ok(session.token);
    const auth = await authFromRequest(db, requestWithCookie(`${SESSION_COOKIE}=${session.token}`), SECRET);
    assert.ok(auth);
    assert.equal(auth.user.id, user.id);
    assert.equal(auth.session.id, session.session.id);
    assert.equal(auth.csrf, csrfFor(SECRET, session.session.id));

    assert.equal(await authFromRequest(db, requestWithCookie(), SECRET), null);
    assert.equal(await authFromRequest(db, requestWithCookie(`${SESSION_COOKIE}=not-a-real-token`), SECRET), null);

    await destroySession(db, session.session.id);
    assert.equal(await authFromRequest(db, requestWithCookie(`${SESSION_COOKIE}=${session.token}`), SECRET), null);

    const expired = await createSession(db, user.id);
    await db.run('UPDATE sessions SET expires_at = $1 WHERE id = $2', [
      new Date(Date.now() - 1_000).toISOString(),
      expired.session.id,
    ]);
    assert.equal(await authFromRequest(db, requestWithCookie(`${SESSION_COOKIE}=${expired.token}`), SECRET), null);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sessions WHERE id = $1', [expired.session.id]))?.n ?? 0), 0);
  } finally {
    await db.close();
  }
});

test('auth: user lookup and GitHub upsert are asynchronous and idempotent', async () => {
  const db = await openTestDatabase();
  try {
    const local = await ensureLocalUser(db);
    assert.deepEqual(await userById(db, local.id), local);
    assert.equal(await userById(db, 'missing'), null);
    assert.deepEqual(await userByLogin(db, 'local-operator'), local);
    assert.equal(await oauthTokenFor(db, local.id), null);

    const profile = { id: 4242, login: 'octo', name: 'Octo', email: null, avatarUrl: null };
    const firstToken = encryptSecret(SECRET, 'ghu_first');
    const first = await upsertGithubUser(db, profile, firstToken);
    assert.equal(first.login, 'octo');
    assert.equal(column(await db.get('SELECT github_id FROM users WHERE id = $1', [first.id]), 'github_id'), '4242');
    assert.equal(await oauthTokenFor(db, first.id), firstToken);

    const secondToken = encryptSecret(SECRET, 'ghu_second');
    const second = await upsertGithubUser(db, { ...profile, name: 'Octo Updated' }, secondToken);
    assert.equal(second.id, first.id);
    assert.equal(second.name, 'Octo Updated');
    assert.equal(await oauthTokenFor(db, first.id), secondToken);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM users WHERE login = $1', ['octo']))?.n ?? 0), 1);
  } finally {
    await db.close();
  }
});
