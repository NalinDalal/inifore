import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database, SessionRow, UserRow } from './db.ts';
import { newId, nowIso } from './db.ts';
import { constantTimeEqual, hmac, hashToken, randomToken } from './crypto.ts';
import { appendSetCookie, HttpError, parseCookies, serializeCookie } from './http.ts';

export const SESSION_COOKIE = 'dl_session';
export const OAUTH_STATE_COOKIE = 'dl_oauth_state';
const SESSION_DAYS = 14;

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  csrf: string;
}

const USER_COLUMNS = 'id, login, name, email, avatar_url, created_at';

export function csrfFor(secret: string, sessionHash: string): string {
  return hmac(secret, `csrf:${sessionHash}`);
}

export function createSession(db: Database, userId: string): { token: string; session: SessionRow } {
  const token = randomToken(32);
  const id = hashToken(token);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(id, userId, createdAt, expiresAt);
  return { token, session: { id, user_id: userId, created_at: createdAt, expires_at: expiresAt } };
}

export function destroySession(db: Database, sessionId: string): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export function setSessionCookie(res: ServerResponse, token: string, secure: boolean): void {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAgeSeconds: SESSION_DAYS * 24 * 60 * 60,
  }));
}

export function clearSessionCookie(res: ServerResponse, secure: boolean): void {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE, '', {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAgeSeconds: 0,
  }));
}

export function setOAuthStateCookie(res: ServerResponse, state: string, secure: boolean): void {
  appendSetCookie(res, serializeCookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAgeSeconds: 10 * 60,
  }));
}

export function readOAuthStateCookie(req: IncomingMessage): string | null {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[OAUTH_STATE_COOKIE] ?? null;
}

export function clearOAuthStateCookie(res: ServerResponse, secure: boolean): void {
  appendSetCookie(res, serializeCookie(OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAgeSeconds: 0,
  }));
}

export function userById(db: Database, userId: string): UserRow | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId);
  return row ? toUser(row) : null;
}

export function userByLogin(db: Database, login: string): UserRow | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE login = ?`).get(login);
  return row ? toUser(row) : null;
}

/** Resolves the cookie to a live session, cleaning expired rows as it goes. */
export function authFromRequest(db: Database, req: IncomingMessage, secret: string): AuthContext | null {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const sessionId = hashToken(token);
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  if (!row) return null;
  const session: SessionRow = {
    id: String(row.id),
    user_id: String(row.user_id),
    created_at: String(row.created_at),
    expires_at: String(row.expires_at),
  };
  if (Date.parse(session.expires_at) <= Date.now()) {
    destroySession(db, session.id);
    return null;
  }
  const user = userById(db, session.user_id);
  if (!user) return null;
  return { user, session, csrf: csrfFor(secret, session.id) };
}

export function requireAuth(db: Database, req: IncomingMessage, secret: string): AuthContext {
  const auth = authFromRequest(db, req, secret);
  if (!auth) throw new HttpError(401, 'authentication required');
  return auth;
}

/** Double-submit CSRF: hidden form field or JSON header, bound to the session. */
export function requireCsrf(req: IncomingMessage, supplied: string | null, auth: AuthContext): void {
  if (!supplied || !constantTimeEqual(supplied, auth.csrf)) {
    throw new HttpError(403, 'invalid CSRF token');
  }
}

export function upsertGithubUser(
  db: Database,
  profile: { id: number; login: string; name: string | null; email: string | null; avatarUrl: string | null },
  encryptedToken: string,
): UserRow {
  const existing = db.prepare('SELECT id FROM users WHERE github_id = ? OR login = ?').get(String(profile.id), profile.login);
  const now = nowIso();
  if (existing) {
    const id = String(existing.id);
    db.prepare('UPDATE users SET login = ?, name = ?, email = ?, avatar_url = ?, github_id = ?, oauth_token = ? WHERE id = ?')
      .run(profile.login, profile.name, profile.email, profile.avatarUrl, String(profile.id), encryptedToken, id);
    const user = userById(db, id);
    if (!user) throw new Error('user vanished during upsert');
    return user;
  }
  const id = newId('usr');
  db.prepare('INSERT INTO users (id, login, name, email, avatar_url, github_id, oauth_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, profile.login, profile.name, profile.email, profile.avatarUrl, String(profile.id), encryptedToken, now);
  const user = userById(db, id);
  if (!user) throw new Error('user insert failed');
  return user;
}

export function ensureLocalUser(db: Database): UserRow {
  const existing = userByLogin(db, 'local-operator');
  if (existing) return existing;
  const id = newId('usr');
  db.prepare('INSERT INTO users (id, login, name, email, avatar_url, github_id, oauth_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'local-operator', 'Local Operator', null, null, null, null, nowIso());
  const user = userById(db, id);
  if (!user) throw new Error('local user insert failed');
  return user;
}

export function oauthTokenFor(db: Database, userId: string): string | null {
  const row = db.prepare('SELECT oauth_token FROM users WHERE id = ?').get(userId);
  if (!row || row.oauth_token === null) return null;
  return String(row.oauth_token);
}

export function toUser(row: Record<string, unknown>): UserRow {
  return {
    id: String(row.id),
    login: String(row.login),
    name: row.name === null ? null : String(row.name),
    email: row.email === null ? null : String(row.email),
    avatar_url: row.avatar_url === null ? null : String(row.avatar_url),
    created_at: String(row.created_at),
  };
}
