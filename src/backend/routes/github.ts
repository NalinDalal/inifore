import type { Database } from '../db.ts';
import {
  installationRowByGithubId,
  insertWebhookDelivery,
  listActiveInstallations,
  listMonitoredReposByFullNameForUser,
  removeRepoByFullNameForUser,
  removeReposForInstallationGithubId,
  revokeInstallationByGithubId,
  revokeInstallationForUserGithubId,
  updatePullRequestStateByNumberForRepoFullName,
  upsertInstallationRow,
  upsertRepoForUser,
} from '../db.ts';
import type { Router } from '../http.ts';
import { readRawBody, sendJson } from '../http.ts';
import { enqueueJob } from '../jobs.ts';
import { fetchUserInstallations, verifyWebhookSignature } from '../github.ts';
import type { GithubInstallation } from '../github.ts';
import { backendLog } from '../opsLog.ts';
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
    const duplicate = await db.transaction(async (tx) => {
      const inserted = await insertWebhookDelivery(tx, { delivery, event, action });
      if (!inserted) return true;
      if (isRecord(payload)) {
        await handleWebhook(tx, await authUserIdForInstallation(tx, payload), event, payload);
      }
      return false;
    });
    if (duplicate) {
      sendJson(res, 202, { ok: true, duplicate: true });
      return;
    }
    sendJson(res, 202, { ok: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function authUserIdForInstallation(db: Database, payload: Record<string, unknown>): Promise<string | null> {
  const installation = isRecord(payload.installation) ? payload.installation : null;
  if (!installation || typeof installation.id !== 'number') return null;
  const row = await installationRowByGithubId(db, installation.id);
  return row ? String(row.user_id) : null;
}

export async function listInstallations(db: Database, userId: string): Promise<GithubInstallation[]> {
  const rows = await listActiveInstallations(db, userId);
  return rows.map((row) => ({
    id: row.installation_id,
    accountLogin: row.account_login,
    accountType: row.account_type,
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
  const existing = await listInstallations(db, userId);
  if (token === null) return existing;
  try {
    // Refresh on every visit so newly installed apps are picked up and stale
    // installation rows from revoked apps stop being queried.
    const found = await fetchUserInstallations(token);
    const foundIds = new Set(found.map((installation) => installation.id));
    await db.transaction(async (tx) => {
      for (const installation of found) {
        await upsertInstallation(tx, userId, installation);
      }
      for (const installation of existing) {
        if (!foundIds.has(installation.id)) {
          await revokeInstallationForUserGithubId(tx, userId, installation.id);
        }
      }
    });
  } catch (error) {
    // A failed installation refresh must not break the route: log it as an
    // operational event (redacted) and fall back to the cached rows.
    backendLog.warn('installation_lookup_failed', 'github installation lookup failed', { error });
  }
  return listInstallations(db, userId);
}

export async function upsertInstallation(db: Database, userId: string, installation: GithubInstallation): Promise<string> {
  return upsertInstallationRow(db, userId, {
    id: installation.id,
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
  });
}

async function handleWebhook(db: Database, userId: string | null, event: string, payload: Record<string, unknown>): Promise<void> {
  const action = typeof payload.action === 'string' ? payload.action : '';
  if (event === 'installation') {
    const installation = isRecord(payload.installation) ? payload.installation : null;
    if (!installation || typeof installation.id !== 'number') return;
    if (action === 'deleted' || action === 'suspend') {
      await revokeInstallationByGithubId(db, installation.id);
      await removeReposForInstallationGithubId(db, installation.id);
    }
    return;
  }

  if (!userId) return;

  if (event === 'installation_repositories' && action === 'removed') {
    const removed = Array.isArray(payload.repositories_removed) ? payload.repositories_removed : [];
    for (const repo of removed) {
      if (!isRecord(repo) || typeof repo.full_name !== 'string') continue;
      await removeRepoByFullNameForUser(db, userId, repo.full_name);
    }
    return;
  }

  if (event === 'push') {
    if (typeof payload.ref !== 'string') return;
    const pushed = isRecord(payload.repository) && typeof payload.repository.full_name === 'string'
      ? payload.repository.full_name
      : null;
    if (!pushed) return;
    const repos = await listMonitoredReposByFullNameForUser(db, userId, pushed);
    for (const repo of repos) {
      const branch = repo.default_branch ?? 'main';
      if (payload.ref !== `refs/heads/${branch}`) continue;
      await enqueueJob(db, {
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
    await updatePullRequestStateByNumberForRepoFullName(db, userId, repo.full_name, pull.number, state);
  }
}

export async function upsertRepo(db: Database, dataDir: string, userId: string, input: {
  source: 'local' | 'github';
  installationId: string | null;
  owner: string;
  name: string;
  fullName: string;
  workspace: string;
  defaultBranch: string;
}): Promise<{ repoId: string; existed: boolean }> {
  return upsertRepoForUser(db, dataDir, userId, input);
}
