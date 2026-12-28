import { join } from 'node:path';
import type { Database } from '../db.ts';
import { installationRowByGithubId, newId, nowIso } from '../db.ts';
import type { Router } from '../http.ts';
import { HttpError, readRawBody, redirect, sendJson } from '../http.ts';
import { randomToken } from '../crypto.ts';
import { enqueueJob } from '../jobs.ts';
import { fetchUserInstallations, verifyWebhookSignature } from '../github.ts';
import type { GithubInstallation } from '../github.ts';
import { type AppContext } from './context.ts';

export function registerGithubWebhookRoutes(router: Router, app: AppContext): void {
  const { db, config } = app;

  // --------------------------------------------------------------- webhook

  router.post('/webhooks/github', async (req, res) => {
    if (!config.github.webhookSecret) {
      sendJson(res, 503, { error: 'webhook secret is not configured' });
      return;
    }
    const raw = await readRawBody(req, 5 * 1024 * 1024);
    if (!verifyWebhookSignature(config.github.webhookSecret, raw, req.headers['x-hub-signature-256'] as string | undefined)) {
      sendJson(res, 401, { error: 'invalid signature' });
      return;
    }
    const delivery = String(req.headers['x-github-delivery'] ?? '');
    const event = String(req.headers['x-github-event'] ?? '');
    if (!delivery || !event) {
      sendJson(res, 400, { error: 'missing delivery or event header' });
      return;
    }
    let payload: unknown = null;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { payload = null; }
    const action = isRecord(payload) && typeof payload.action === 'string' ? payload.action : null;
    const inserted = db.prepare('INSERT OR IGNORE INTO webhook_events (id, delivery, event, action, received_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId('wh'), delivery, event, action, nowIso());
    if (inserted.changes === 0) {
      sendJson(res, 202, { ok: true, duplicate: true });
      return;
    }
    if (isRecord(payload)) handleWebhook(db, authUserIdForInstallation(db, payload), event, payload);
    sendJson(res, 202, { ok: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function authUserIdForInstallation(db: Database, payload: Record<string, unknown>): string | null {
  const installation = isRecord(payload.installation) ? payload.installation : null;
  if (!installation || typeof installation.id !== 'number') return null;
  const row = installationRowByGithubId(db, installation.id);
  return row ? String(row.user_id) : null;
}

export function listInstallations(db: Database, userId: string): GithubInstallation[] {
  const rows = db.prepare('SELECT * FROM installations WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC').all(userId);
  return rows.map((row) => ({
    id: Number(row.installation_id),
    accountLogin: String(row.account_login),
    accountType: String(row.account_type),
  }));
}

/**
 * The installations table is a cache of what GitHub already knows. When the
 * row is missing (fresh data directory, restored backup, a callback that never
 * fired) the UI must ask GitHub instead of claiming the App is not installed.
 */
export async function syncInstallations(
  db: Database,
  userId: string,
  token: string | null,
): Promise<GithubInstallation[]> {
  const existing = listInstallations(db, userId);
  if (token === null) return existing;
  try {
    // Refresh on every visit so newly installed apps are picked up and stale
    // installation rows from revoked apps stop being queried.
    const found = await fetchUserInstallations(token);
    const foundIds = new Set(found.map((installation) => installation.id));
    for (const installation of found) {
      upsertInstallation(db, userId, installation);
    }
    const revoke = db.prepare('UPDATE installations SET revoked_at = ? WHERE user_id = ? AND installation_id = ? AND revoked_at IS NULL');
    for (const installation of existing) {
      if (!foundIds.has(installation.id)) revoke.run(nowIso(), userId, installation.id);
    }
  } catch (error) {
    console.error('[inifore] installation lookup failed:', error instanceof Error ? error.message : error);
  }
  return listInstallations(db, userId);
}

export function upsertInstallation(db: Database, userId: string, installation: GithubInstallation): string {
  const existing = db.prepare('SELECT id FROM installations WHERE user_id = ? AND installation_id = ?')
    .get(userId, installation.id);
  if (existing) {
    db.prepare('UPDATE installations SET account_login = ?, account_type = ?, revoked_at = NULL WHERE id = ?')
      .run(installation.accountLogin, installation.accountType, String(existing.id));
    return String(existing.id);
  }
  const id = newId('ins');
  db.prepare(`
    INSERT INTO installations (id, user_id, installation_id, account_login, account_type, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, userId, installation.id, installation.accountLogin, installation.accountType, nowIso());
  return id;
}

function handleWebhook(db: Database, userId: string | null, event: string, payload: Record<string, unknown>): void {
  const action = typeof payload.action === 'string' ? payload.action : '';
  if (event === 'installation') {
    const installation = isRecord(payload.installation) ? payload.installation : null;
    if (!installation || typeof installation.id !== 'number') return;
    if (action === 'deleted' || action === 'suspend') {
      db.prepare('UPDATE installations SET revoked_at = ? WHERE installation_id = ?').run(nowIso(), installation.id);
      db.prepare(`
        UPDATE repos SET removed_at = ? WHERE installation_id IN (
          SELECT id FROM installations WHERE installation_id = ?
        )
      `).run(nowIso(), installation.id);
    }
    return;
  }

  if (!userId) return;

  if (event === 'installation_repositories' && action === 'removed') {
    const removed = Array.isArray(payload.repositories_removed) ? payload.repositories_removed : [];
    for (const repo of removed) {
      if (!isRecord(repo) || typeof repo.full_name !== 'string') continue;
      db.prepare('UPDATE repos SET removed_at = ? WHERE user_id = ? AND full_name = ?')
        .run(nowIso(), userId, repo.full_name);
    }
    return;
  }

  if (event === 'push') {
    if (typeof payload.ref !== 'string') return;
    const pushed = isRecord(payload.repository) && typeof payload.repository.full_name === 'string'
      ? payload.repository.full_name
      : null;
    if (!pushed) return;
    const repos = db.prepare('SELECT * FROM repos WHERE user_id = ? AND full_name = ? AND removed_at IS NULL AND monitoring = 1').all(userId, pushed);
    for (const row of repos) {
      const repo = toRepo(row);
      const branch = repo.default_branch ?? 'main';
      if (payload.ref !== `refs/heads/${branch}`) continue;
      enqueueJob(db, {
        userId,
        type: 'sync_repo',
        payload: { repoId: repo.id },
        dedupeKey: `sync:${repo.id}`,
      });
    }
    return;
  }

  if (event === 'pull_request') {
    const pull = isRecord(payload.pull_request) ? payload.pull_request : null;
    const repo = isRecord(payload.repository) ? payload.repository : null;
    if (!pull || !repo || typeof pull.number !== 'number' || typeof repo.full_name !== 'string') return;
    if (action !== 'closed' && action !== 'reopened' && action !== 'edited') return;
    const state = pull.merged === true ? 'merged' : typeof pull.state === 'string' ? pull.state : 'open';
    db.prepare(`
      UPDATE pull_requests SET state = ?, updated_at = ?
      WHERE number = ? AND repo_id IN (SELECT id FROM repos WHERE user_id = ? AND full_name = ?)
    `).run(state, nowIso(), pull.number, userId, repo.full_name);
  }
}

export function upsertRepo(db: Database, dataDir: string, userId: string, input: {
  source: 'local' | 'github';
  installationId: string | null;
  owner: string;
  name: string;
  fullName: string;
  workspace: string;
  defaultBranch: string;
}): { repoId: string; existed: boolean } {
  const existing = db.prepare('SELECT * FROM repos WHERE user_id = ? AND full_name = ?').get(userId, input.fullName);
  if (existing) {
    const id = String(existing.id);
    const workspace = input.source === 'local'
      ? input.workspace
      : String(existing.workspace) || input.workspace;
    db.prepare('UPDATE repos SET removed_at = NULL, monitoring = 1, workspace = ?, default_branch = ?, owner = ?, name = ?, source = ?, installation_id = ? WHERE id = ?')
      .run(workspace, input.defaultBranch, input.owner, input.name, input.source, input.installationId, id);
    return { repoId: id, existed: true };
  }
  const id = newId('repo');
  const workspace = input.workspace || join(dataDir, 'workspaces', id);
  db.prepare(`
    INSERT INTO repos (id, user_id, installation_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, userId, input.installationId, input.source, input.owner, input.name, input.fullName, workspace, input.defaultBranch, nowIso());
  return { repoId: id, existed: false };
}
