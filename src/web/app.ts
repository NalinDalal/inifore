import type { IncomingMessage, ServerResponse } from 'node:http';
import { accessSync, constants as fsConstants, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import type { Database, DriftRow } from './db.ts';
import {
  installationRowByGithubId,
  newId,
  nowIso,
  listRepos,
  getJob,
  repoById,
  setUserAgentCmd,
  toRepo,
  userSettings,
} from './db.ts';
import type { WebConfig } from './config.ts';
import { githubAppReady, githubMissingSetting, runnerModeEnabled } from './config.ts';
import type { AuthContext } from './auth.ts';
import {
  authFromRequest,
  clearOAuthStateCookie,
  clearSessionCookie,
  createSession,
  destroySession,
  ensureLocalUser,
  oauthTokenFor,
  readOAuthStateCookie,
  requireCsrf,
  setOAuthStateCookie,
  setSessionCookie,
  upsertGithubUser,
  userByLogin,
} from './auth.ts';
import { constantTimeEqual, decryptSecret, encryptSecret, randomToken } from './crypto.ts';
import {
  appendSetCookie,
  assertSameOrigin,
  HttpError,
  parseCookies,
  parseForm,
  readRawBody,
  redirect,
  Router,
  securityHeaders,
  sendHtml,
  sendJson,
  sendText,
  serializeCookie,
  wantsJson,
} from './http.ts';
import {
  authorizeUrl,
  exchangeOAuthCode,
  fetchInstallationRepos,
  fetchProfile,
  fetchUserInstallations,
  installUrl,
  verifyWebhookSignature,
} from './github.ts';
import type { GithubInstallation, GithubRepoSummary } from './github.ts';
import { enqueueJob } from './jobs.ts';
import { git, isGitRepo } from './workspaces.ts';
import { loadInventory } from '../store.ts';
import {
  activeJobFor,
  dashboardCounts,
  getDriftDetail,
  jobScoped,
  latestActiveJob,
  listDrift,
  pullRequestsForUser,
  recentJobs,
  repoSummaries,
} from './queries.ts';
import type { DriftFilter } from './queries.ts';
import { sourceRowId } from './pipeline/shared.ts';
import { renderLayout } from './views/layout.ts';
import { renderDashboard } from './views/dashboard.ts';
import { renderChanges, renderChangesForRepo } from './views/changes.ts';
import { renderChangeDetail } from './views/changeDetail.ts';
import { renderRepos, renderRepoDetail } from './views/repos.ts';
import { renderPulls } from './views/pulls.ts';
import { renderSettings } from './views/settingsView.ts';
import { renderLogin } from './views/login.ts';
import { getPullRequestForDrift, getRemediationForDrift, listRepoSources as listSources } from './db.ts';
import { getInvestigationForDrift } from './db.ts';
import { runnerJobFromRow } from './pipeline/runnerDispatch.ts';
import { applyRunnerResult } from './pipeline/runnerCallback.ts';
import {
  RUNNER_JOB_HEADER,
  RUNNER_SIGNATURE_HEADER,
  deriveJobToken,
  isExpired,
  parseRunnerResult,
  tokenMatches,
  verifyWithToken,
} from '../runner/protocol.ts';

export interface AppDeps {
  db: Database;
  config: WebConfig;
}

type AppHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

const NEXT_COOKIE = 'dl_oauth_next';
const MAX_FORM_BYTES = 256 * 1024;
const ASSET_TYPES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'favicon.svg': 'image/svg+xml',
};

function isHttps(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

function secureCookies(config: WebConfig): boolean {
  return config.production || isHttps(config.publicUrl);
}

function safeNext(value: string | null): string {
  if (!value) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

function flashFrom(url: URL): { notice: string | null; tone: 'ok' | 'danger' | 'warn' } {
  const notice = url.searchParams.get('notice');
  const tone = url.searchParams.get('tone');
  return {
    notice: notice ? notice.slice(0, 300) : null,
    tone: tone === 'danger' || tone === 'warn' ? tone : 'ok',
  };
}

function withNotice(path: string, notice: string, tone: 'ok' | 'danger' | 'warn' = 'ok'): string {
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}notice=${encodeURIComponent(notice)}&tone=${tone}`;
}

function httpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseDriftFilter(value: string | null): DriftFilter {
  if (value === 'breaking' || value === 'affected' || value === 'needs_review' || value === 'not_affected' || value === 'attention' || value === 'proven') return value;
  return 'all';
}

function verifyBootstrap(config: WebConfig, token: string | null): boolean {
  if (!config.bootstrapToken || !token) return false;
  return constantTimeEqual(config.bootstrapToken, token);
}

export function createApp(deps: AppDeps): AppHandler {
  const { db, config } = deps;
  const router = new Router();
  const githubReady = githubAppReady(config);
  const githubMissing = githubMissingSetting(config);
  const secure = secureCookies(config);

  function oauthTokenForUser(userId: string): string | null {
    const encrypted = oauthTokenFor(db, userId);
    if (!encrypted) return null;
    return decryptSecret(config.secret, encrypted);
  }

  function render(req: IncomingMessage, res: ServerResponse, auth: AuthContext, input: {
    title: string;
    active: 'dashboard' | 'changes' | 'repos' | 'prs' | 'settings' | 'none';
    content: string;
    url: URL;
    status?: number;
  }): void {
    const flash = flashFrom(input.url);
    sendHtml(res, input.status ?? 200, renderLayout({
      title: input.title,
      active: input.active,
      user: { login: auth.user.login, avatar_url: auth.user.avatar_url },
      csrf: auth.csrf,
      content: input.content,
      githubReady,
      localMode: config.allowLocalAuth || config.allowLocalRepos,
      flash: flash.notice,
      flashTone: flash.tone,
    }));
  }

  function pageAuth(req: IncomingMessage, res: ServerResponse, url: URL): AuthContext | null {
    const auth = authFromRequest(db, req, config.secret);
    if (auth) return auth;
    const next = `${url.pathname}${url.search}`;
    redirect(res, `/login?next=${encodeURIComponent(next)}`);
    return null;
  }

  async function readForm(req: IncomingMessage, auth: AuthContext): Promise<Record<string, string>> {
    assertSameOrigin(req, config.publicUrl);
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim();
    if (type !== 'application/x-www-form-urlencoded') throw new HttpError(415, 'expected a form submission');
    const raw = await readRawBody(req, MAX_FORM_BYTES);
    const body = parseForm(raw);
    requireCsrf(req, body._csrf ?? null, auth);
    return body;
  }

  function renderErrorPage(req: IncomingMessage, res: ServerResponse, status: number, message: string): void {
    if (wantsJson(req)) {
      sendJson(res, status, { error: message });
      return;
    }
    const auth = authFromRequest(db, req, config.secret);
    if (!auth) {
      sendHtml(res, status, renderLogin({
        githubReady,
        allowLocalAuth: config.allowLocalAuth,
        error: message,
        next: null,
        setupIncomplete: !githubReady && !config.allowLocalAuth,
      }));
      return;
    }
    sendHtml(res, status, renderLayout({
      title: `${status}`,
      active: 'none',
      user: { login: auth.user.login, avatar_url: auth.user.avatar_url },
      csrf: auth.csrf,
      content: `<header class="page-head"><h1>${status}</h1><p class="subtitle">${message.replace(/[<>&"']/g, '')}</p></header><p><a class="btn" href="/">Back to overview</a></p>`,
      githubReady,
      localMode: config.allowLocalAuth || config.allowLocalRepos,
    }));
  }

  function requireRepo(userId: string, repoId: string): ReturnType<typeof repoById> {
    const repo = repoById(db, repoId);
    if (!repo || repo.user_id !== userId) throw new HttpError(404, 'repository not found');
    return repo;
  }

  function requireDrift(userId: string, driftId: string): DriftRow {
    const row = db.prepare('SELECT * FROM drift_events WHERE id = ? AND user_id = ?').get(driftId, userId);
    if (!row) throw new HttpError(404, 'change not found');
    return mapDrift(row);
  }

  function mapDrift(row: Record<string, unknown>): DriftRow {
    return {
      id: String(row.id),
      repo_id: String(row.repo_id),
      user_id: String(row.user_id),
      provider: String(row.provider),
      event_key: String(row.event_key),
      source_id: String(row.source_id),
      source_kind: String(row.source_kind),
      summary: String(row.summary),
      severity: row.severity === 'breaking' || row.severity === 'warning' ? row.severity : 'info',
      detected_at: String(row.detected_at),
      payload: String(row.payload),
      impacts: String(row.impacts),
      created_at: String(row.created_at),
    };
  }

  // ---------------------------------------------------------------- pages

  router.get('/', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const repos = repoSummaries(db, auth.user.id);
    render(req, res, auth, {
      title: 'Overview',
      active: 'dashboard',
      url: ctx.url,
      content: renderDashboard({
        counts: dashboardCounts(db, auth.user.id),
        repos,
        drift: listDrift(db, auth.user.id, { limit: 30 }),
        jobs: recentJobs(db, auth.user.id, 6),
        csrf: auth.csrf,
        githubReady,
        githubMissing,
        activeJob: latestActiveJob(db, auth.user.id),
      }),
    });
  });

  router.get('/login', (req, res, ctx) => {
    const auth = authFromRequest(db, req, config.secret);
    const next = safeNext(ctx.url.searchParams.get('next'));
    if (auth) {
      redirect(res, next);
      return;
    }
    sendHtml(res, 200, renderLogin({
      githubReady,
      allowLocalAuth: config.allowLocalAuth,
      error: ctx.url.searchParams.get('error'),
      next: next === '/' ? null : next,
      setupIncomplete: !githubReady && !config.allowLocalAuth,
    }));
  });

  router.post('/auth/local', async (req, res, ctx) => {
    assertSameOrigin(req, config.publicUrl);
    if (!config.allowLocalAuth) throw new HttpError(404, 'local auth is disabled');
    const raw = await readRawBody(req, MAX_FORM_BYTES);
    const body = parseForm(raw);
    const user = ensureLocalUser(db);
    const session = createSession(db, user.id);
    setSessionCookie(res, session.token, secure);
    redirect(res, safeNext(body.next ?? null));
    void ctx;
  });

  router.get('/auth/bootstrap', (req, res, ctx) => {
    if (!verifyBootstrap(config, ctx.url.searchParams.get('token'))) {
      throw new HttpError(404, 'not found');
    }
    const user = ensureLocalUser(db);
    const session = createSession(db, user.id);
    setSessionCookie(res, session.token, secure);
    redirect(res, safeNext(ctx.url.searchParams.get('next')));
  });

  router.get('/auth/github', (req, res, ctx) => {
    if (!githubReady) throw new HttpError(503, 'GitHub OAuth is not configured');
    const next = safeNext(ctx.url.searchParams.get('next'));
    const state = randomToken(24);
    setOAuthStateCookie(res, state, secure);
    appendSetCookie(res, serializeCookie(NEXT_COOKIE, next, {
      httpOnly: true, secure, sameSite: 'Lax', maxAgeSeconds: 15 * 60,
    }));
    redirect(res, authorizeUrl(
      config.github.clientId ?? '',
      `${config.publicUrl}/auth/github/callback`,
      state,
    ));
  });

  router.get('/auth/github/callback', async (req, res, ctx) => {
    if (!githubReady) throw new HttpError(503, 'GitHub OAuth is not configured');
    const state = ctx.url.searchParams.get('state');
    const expected = readOAuthStateCookie(req);
    clearOAuthStateCookie(res, secure);
    const cookies = parseCookies(req.headers.cookie);
    const next = safeNext(cookies[NEXT_COOKIE] ?? null);
    appendSetCookie(res, serializeCookie(NEXT_COOKIE, '', { httpOnly: true, secure, sameSite: 'Lax', maxAgeSeconds: 0 }));
    if (!state || !expected || !constantTimeEqual(state, expected)) {
      redirect(res, '/login?error=Sign-in%20state%20did%20not%20match.%20Try%20again.');
      return;
    }
    const code = ctx.url.searchParams.get('code');
    if (!code) {
      redirect(res, '/login?error=GitHub%20did%20not%20return%20a%20code.');
      return;
    }
    try {
      const token = await exchangeOAuthCode({
        clientId: config.github.clientId ?? '',
        clientSecret: config.github.clientSecret ?? '',
        code,
        redirectUri: `${config.publicUrl}/auth/github/callback`,
      });
      const profile = await fetchProfile(token.accessToken);
      const user = upsertGithubUser(db, profile, encryptSecret(config.secret, token.accessToken));
      const session = createSession(db, user.id);
      setSessionCookie(res, session.token, secure);
      redirect(res, next);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GitHub sign-in failed';
      console.error('[driftlock] github oauth failed:', message);
      redirect(res, `/login?error=${encodeURIComponent('GitHub sign-in failed. Check the App client configuration.')}`);
    }
  });

  router.post('/auth/logout', async (req, res) => {
    const auth = authFromRequest(db, req, config.secret);
    if (auth) {
      assertSameOrigin(req, config.publicUrl);
      const raw = await readRawBody(req, MAX_FORM_BYTES);
      const body = parseForm(raw);
      requireCsrf(req, body._csrf ?? null, auth);
      destroySession(db, auth.session.id);
    }
    clearSessionCookie(res, secure);
    redirect(res, '/login');
  });

  router.get('/github/install', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    if (!githubReady || !config.github.appSlug) throw new HttpError(503, 'GitHub App is not configured');
    redirect(res, installUrl(config.github.appSlug, randomToken(16)));
  });

  router.get('/github/install/callback', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const installationIdRaw = ctx.url.searchParams.get('installation_id');
    const installationId = installationIdRaw ? Number.parseInt(installationIdRaw, 10) : Number.NaN;
    if (!Number.isFinite(installationId)) {
      redirect(res, withNotice('/repos', 'GitHub did not return an installation id.', 'danger'));
      return;
    }
    const token = oauthTokenForUser(auth.user.id);
    if (!token) {
      const back = `/github/install/callback?installation_id=${encodeURIComponent(String(installationId))}&setup_action=${encodeURIComponent(ctx.url.searchParams.get('setup_action') ?? 'install')}`;
      redirect(res, `/auth/github?next=${encodeURIComponent(back)}`);
      return;
    }
    try {
      const installations = await fetchUserInstallations(token);
      const found = installations.find((installation) => installation.id === installationId);
      if (!found) {
        redirect(res, withNotice('/repos', 'That installation is not visible to your GitHub account.', 'danger'));
        return;
      }
      upsertInstallation(db, auth.user.id, found);
      redirect(res, withNotice('/repos', `GitHub App installed on ${found.accountLogin}. Choose repositories to connect.`));
    } catch (error) {
      console.error('[driftlock] installation callback failed:', error instanceof Error ? error.message : error);
      redirect(res, withNotice('/repos', 'Could not verify the GitHub installation.', 'danger'));
    }
  });

  router.get('/repos', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const token = oauthTokenForUser(auth.user.id);
    const installations = await syncInstallations(db, auth.user.id, token);
    let githubRepos: GithubRepoSummary[] | null = null;
    let githubError: string | null = null;
    if (githubReady && token && installations.length > 0) {
      const collected: GithubRepoSummary[] = [];
      for (const installation of installations.slice(0, 5)) {
        try {
          const repos = await fetchInstallationRepos(token, installation.id);
          collected.push(...repos);
        } catch (error) {
          githubError = error instanceof Error ? error.message : String(error);
        }
      }
      githubRepos = collected;
    }
    render(req, res, auth, {
      title: 'Repositories',
      active: 'repos',
      url: ctx.url,
      content: renderRepos({
        repos: repoSummaries(db, auth.user.id),
        csrf: auth.csrf,
        githubReady,
        githubMissing,
        allowLocalRepos: config.allowLocalRepos,
        installations,
        githubRepos,
        githubError,
        signedInWithGithub: token !== null,
      }),
    });
  });

  router.post('/repos/local', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    if (!config.allowLocalRepos) throw new HttpError(404, 'local repositories are disabled');
    const body = await readForm(req, auth);
    const rawPath = (body.path ?? '').trim();
    if (!rawPath || !isAbsolute(rawPath)) {
      redirect(res, withNotice('/repos', 'Enter an absolute path to a git repository.', 'danger'));
      return;
    }
    const workspace = resolve(rawPath);
    if (!existsSync(workspace)) {
      redirect(res, withNotice('/repos', `Path does not exist: ${workspace}`, 'danger'));
      return;
    }
    if (!(await isGitRepo(workspace))) {
      redirect(res, withNotice('/repos', 'That path is not a git repository. DriftLock needs git for its proof gates.', 'danger'));
      return;
    }
    let branch = 'main';
    try {
      branch = (await git(workspace, ['symbolic-ref', '--short', 'HEAD'])).trim() || 'main';
    } catch {
      // Detached HEAD is fine; the engine pins the current commit.
    }
    const name = (body.name ?? '').trim() || basename(workspace);
    const result = upsertRepo(db, config.dataDir, auth.user.id, {
      source: 'local',
      installationId: null,
      owner: 'local',
      name,
      fullName: name,
      workspace,
      defaultBranch: branch,
    });
    redirect(res, result.existed
      ? withNotice(`/repos/${result.repoId}`, 'That repository was already connected; existing history is kept.')
      : withNotice(`/repos/${result.repoId}`, 'Repository connected. Run the first sync to store a baseline.'));
  });

  router.post('/repos/github', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    if (!githubReady) throw new HttpError(503, 'GitHub App is not configured');
    const body = await readForm(req, auth);
    const owner = (body.owner ?? '').trim();
    const name = (body.name ?? '').trim();
    const defaultBranch = (body.defaultBranch ?? 'main').trim() || 'main';
    if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(name)) {
      redirect(res, withNotice('/repos', 'Invalid repository name.', 'danger'));
      return;
    }
    const token = oauthTokenForUser(auth.user.id);
    if (!token) {
      redirect(res, '/auth/github?next=/repos');
      return;
    }
    try {
      const installations = await fetchUserInstallations(token);
      let matched: { installation: GithubInstallation; repo: GithubRepoSummary } | null = null;
      for (const installation of installations) {
        const repos = await fetchInstallationRepos(token, installation.id);
        const repo = repos.find((candidate) => candidate.owner.toLowerCase() === owner.toLowerCase() && candidate.name.toLowerCase() === name.toLowerCase());
        if (repo) {
          matched = { installation, repo };
          break;
        }
      }
      if (!matched) {
        redirect(res, withNotice('/repos', 'That repository is not accessible to your GitHub App installation.', 'danger'));
        return;
      }
      const installationRowId = upsertInstallation(db, auth.user.id, matched.installation);
      const result = upsertRepo(db, config.dataDir, auth.user.id, {
        source: 'github',
        installationId: installationRowId,
        owner: matched.repo.owner,
        name: matched.repo.name,
        fullName: matched.repo.fullName,
        workspace: '',
        defaultBranch: matched.repo.defaultBranch || defaultBranch,
      });
      redirect(res, result.existed
        ? withNotice(`/repos/${result.repoId}`, 'That repository was already connected.')
        : withNotice(`/repos/${result.repoId}`, 'Repository connected. Run the first sync to clone it and store a baseline.'));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GitHub request failed';
      console.error('[driftlock] repo connect failed:', message);
      redirect(res, withNotice('/repos', `GitHub could not verify that repository: ${message.slice(0, 160)}`, 'danger'));
    }
  });

  router.get('/repos/:id', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const repo = requireRepo(auth.user.id, ctx.params.id);
    const summary = repoSummaries(db, auth.user.id).find((entry) => entry.repo.id === repo.id);
    if (!summary) throw new HttpError(404, 'repository not found');
    const activeSync = activeJobFor(db, auth.user.id, 'sync_repo', 'repoId', repo.id);
    const discoveryRow = db.prepare('SELECT value FROM repo_kv WHERE repo_id = ? AND key = ?').get(repo.id, 'discovery-result') as { value: string } | undefined;
    let discovery: Record<string, unknown> | null = null;
    if (discoveryRow?.value) { try { discovery = JSON.parse(String(discoveryRow.value)); } catch { discovery = null; } }

    const q = (ctx.url.searchParams.get('q') ?? '').trim().slice(0, 200);
    let endpointSearch: { q: string; results: { provider: string | null; target: string | null; pattern: string; file: string; line: number; snippet: string; detail: string }[]; total: number } | undefined;
    if (q) {
      const inventory = await loadInventory(repo.workspace);
      const needle = q.toLowerCase();
      const all = (inventory?.findings ?? []).filter((f) => {
        const hay = `${f.provider ?? ''} ${f.target ?? ''} ${f.pattern} ${f.file} ${f.snippet} ${f.detail}`.toLowerCase();
        return hay.includes(needle);
      });
      endpointSearch = {
        q,
        total: all.length,
        results: all.slice(0, 100).map((f) => ({
          provider: f.provider,
          target: f.target,
          pattern: f.pattern,
          file: f.file,
          line: f.line,
          snippet: f.snippet,
          detail: f.detail,
        })),
      };
    }

    render(req, res, auth, {
      title: repo.full_name,
      active: 'repos',
      url: ctx.url,
      content: renderRepoDetail({
        repo: summary,
        sources: listSources(db, repo.id),
        changes: renderChangesForRepo(listDrift(db, auth.user.id, { repoId: repo.id, limit: 10 }), repo.full_name),
        csrf: auth.csrf,
        activeSyncJobId: activeSync?.id ?? null,
        agentConfigured: agentConfiguredFor(db, config, auth.user.id),
        githubReady,
        discovery,
        endpointSearch,
      }),
    });
  });

  router.post('/repos/:id/sync', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    enqueueJob(db, {
      userId: auth.user.id,
      type: 'sync_repo',
      payload: { repoId: repo.id },
      dedupeKey: `sync:${repo.id}`,
    });
    redirect(res, withNotice(`/repos/${repo.id}`, 'Sync queued. It keeps running if you refresh the page.'));
  });

  router.post('/repos/:id/sources', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const body = await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    const url = (body.url ?? '').trim();
    const provider = (body.provider ?? '').trim();
    const kind = body.kind === 'changelog' || body.kind === 'docs' || body.kind === 'release' ? body.kind : 'spec';
    const label = (body.label ?? '').trim() || kind;
    if (!httpUrl(url) || provider.length === 0) {
      redirect(res, withNotice(`/repos/${repo.id}`, 'A provider name and an http(s) URL are required.', 'danger'));
      return;
    }
    const sourceId = sourceRowId(provider, kind, label, repo.id, url);
    db.prepare(`
      INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'custom', ?)
      ON CONFLICT(repo_id, url) DO UPDATE SET provider = excluded.provider, kind = excluded.kind, label = excluded.label
    `).run(sourceId, repo.id, provider, kind, label, url, nowIso());
    redirect(res, withNotice(`/repos/${repo.id}`, 'Source added. The next sync fetches it.'));
  });

  router.post('/repos/:id/sources/:sourceId/remove', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    db.prepare('DELETE FROM repo_sources WHERE id = ? AND repo_id = ?').run(ctx.params.sourceId, repo.id);
    redirect(res, withNotice(`/repos/${repo.id}`, 'Source removed. Stored evidence is retained.'));
  });

  router.post('/repos/:id/settings', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const body = await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    const text = (k: string, max = 500): string | null => {
      const v = (body[k] ?? '').trim();
      if (!v) return null;
      return v.slice(0, max);
    };
    const num = (k: string, min: number, max: number): number | null => {
      const v = (body[k] ?? '').trim();
      if (!v) return null;
      const n = Number.parseInt(v, 10);
      if (!Number.isFinite(n) || n < min || n > max) return NaN;
      return n;
    };
    const testCmd = text('test_cmd', 300);
    const agentCmd = text('agent_cmd', 500);
    const agentProvider = text('agent_provider', 100);
    const agentModel = text('agent_model', 200);
    const providerOverride = text('provider_override', 1000);
    const agentTimeoutMs = num('agent_timeout_ms', 1000, 60 * 60 * 1000);
    const maxRounds = num('max_rounds', 1, 10);
    if (Number.isNaN(agentTimeoutMs) || Number.isNaN(maxRounds)) {
      redirect(res, withNotice(`/repos/${repo.id}`, 'Timeout or max rounds is out of range.', 'danger'));
      return;
    }
    if (providerOverride && !/^https?:\/\//.test(providerOverride) && !providerOverride.startsWith('file://')) {
      redirect(res, withNotice(`/repos/${repo.id}`, 'Provider override must be an http(s) or file:// URL.', 'danger'));
      return;
    }
    db.prepare(`UPDATE repos SET test_cmd = ?, agent_cmd = ?, agent_provider = ?, agent_model = ?, agent_timeout_ms = ?, max_rounds = ?, provider_override = ? WHERE id = ? AND user_id = ?`)
      .run(testCmd, agentCmd, agentProvider, agentModel, agentTimeoutMs, maxRounds, providerOverride, repo.id, auth.user.id);
    redirect(res, withNotice(`/repos/${repo.id}`, 'Repository settings saved (applies to this repository only).'));
  });

  router.post('/repos/:id/monitoring', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const body = await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    const monitoring = body.monitoring === '1' ? 1 : 0;
    db.prepare('UPDATE repos SET monitoring = ? WHERE id = ? AND user_id = ?').run(monitoring, repo.id, auth.user.id);
    redirect(res, withNotice(`/repos/${repo.id}`, monitoring === 1 ? 'Monitoring resumed.' : 'Monitoring paused. Manual syncs still work.'));
  });

  router.post('/repos/:id/remove', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const repo = requireRepo(auth.user.id, ctx.params.id);
    db.prepare('UPDATE repos SET removed_at = ? WHERE id = ? AND user_id = ?').run(nowIso(), repo.id, auth.user.id);
    redirect(res, withNotice('/repos', `${repo.full_name} disconnected.`));
  });

  // --------------------------------------------------------------- changes

  router.get('/changes', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const filter = parseDriftFilter(ctx.url.searchParams.get('filter'));
    const repositories = listRepos(db, auth.user.id).length;
    render(req, res, auth, {
      title: 'API changes',
      active: 'changes',
      url: ctx.url,
      content: renderChanges({
        items: listDrift(db, auth.user.id, { filter, limit: 200 }),
        filter,
        csrf: auth.csrf,
        repositories,
      }),
    });
  });

  router.get('/changes/:id', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const detail = getDriftDetail(db, auth.user.id, ctx.params.id);
    if (!detail) throw new HttpError(404, 'change not found');
    const drift = detail.item.drift;
    const investigationJob = activeJobFor(db, auth.user.id, 'investigate', 'driftId', drift.id);
    const remediationJob = activeJobFor(db, auth.user.id, 'remediate', 'driftId', drift.id);
    const prJob = activeJobFor(db, auth.user.id, 'create_pr', 'driftId', drift.id);
    const discoveryRow = db.prepare('SELECT value FROM repo_kv WHERE repo_id = ? AND key = ?').get(detail.item.repo.id, 'discovery-result') as { value: string } | undefined;
    let discovery: Record<string, unknown> | null = null;
    if (discoveryRow?.value) { try { discovery = JSON.parse(String(discoveryRow.value)); } catch { discovery = null; } }
    let remediationEvents: any[] = [];
    if (detail.remediation) {
      try {
        remediationEvents = db.prepare('SELECT seq,event_type,actor,status,command,exit_code,duration_ms,metadata,created_at FROM remediation_events WHERE remediation_id = ? ORDER BY seq ASC LIMIT 200').all(detail.remediation.id) as any[];
      } catch { remediationEvents = []; }
    }
    render(req, res, auth, {
      title: drift.summary,
      active: 'changes',
      url: ctx.url,
      content: renderChangeDetail({
        drift,
        repo: detail.item.repo,
        investigation: detail.investigation,
        remediation: detail.remediation,
        pullRequest: detail.pullRequest,
        csrf: auth.csrf,
        activeInvestigateJob: investigationJob,
        activeRemediateJob: remediationJob,
        activePrJob: prJob,
        agentConfigured: agentConfiguredFor(db, config, auth.user.id),
        canOpenPullRequest: githubReady && detail.item.repo.source === 'github',
        githubReady,
        discovery,
        remediationEvents,
      }),
    });
  });

  router.post('/changes/:id/investigate', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const drift = requireDrift(auth.user.id, ctx.params.id);
    if (!agentConfiguredFor(db, config, auth.user.id)) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'No agent is configured. Set an agent command before investigating.', 'danger'));
      return;
    }
    const existing = activeJobFor(db, auth.user.id, 'investigate', 'driftId', drift.id);
    if (existing) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'An investigation is already running for this change.'));
      return;
    }
    enqueueJob(db, {
      userId: auth.user.id,
      type: 'investigate',
      payload: { driftId: drift.id },
      dedupeKey: `investigate:${drift.id}`,
    });
    redirect(res, withNotice(`/changes/${drift.id}`, 'Investigation queued. It survives refreshes and restarts.'));
  });

  router.post('/changes/:id/remediate', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const drift = requireDrift(auth.user.id, ctx.params.id);
    const investigation = getInvestigationForDrift(db, drift.id);
    if (!investigation || investigation.classification !== 'affected') {
      redirect(res, withNotice(`/changes/${drift.id}`, 'Remediation requires an investigation that classified this change as affected.', 'danger'));
      return;
    }
    if (!agentConfiguredFor(db, config, auth.user.id)) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'No remediation agent is configured.', 'danger'));
      return;
    }
    const useRunner = runnerModeEnabled(config);
    const jobType = useRunner ? 'dispatch_runner' : 'remediate';
    const existing = activeJobFor(db, auth.user.id, jobType, 'driftId', drift.id);
    if (existing) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'A remediation is already running for this change.'));
      return;
    }
    enqueueJob(db, {
      userId: auth.user.id,
      type: jobType,
      payload: { driftId: drift.id },
      dedupeKey: `remediate:${drift.id}`,
    });
    redirect(res, withNotice(
      `/changes/${drift.id}`,
      useRunner
        ? 'Remediation queued for an ephemeral runner. DriftLock waits for the signed proof callback; nothing is merged.'
        : 'Remediation queued. DriftLock will run every proof gate before reporting success.',
    ));
  });

  router.post('/changes/:id/pull-request', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const drift = requireDrift(auth.user.id, ctx.params.id);
    const repo = repoById(db, drift.repo_id);
    if (!repo || repo.user_id !== auth.user.id) throw new HttpError(404, 'repository not found');
    const remediation = getRemediationForDrift(db, drift.id);
    if (!remediation || remediation.status !== 'proven') {
      redirect(res, withNotice(`/changes/${drift.id}`, 'A pull request requires a proven remediation.', 'danger'));
      return;
    }
    if (repo.source !== 'github' || !repo.installation_id) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'Connect this repository through GitHub to open a pull request.', 'danger'));
      return;
    }
    if (!githubReady) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'GitHub App is not configured on this server.', 'danger'));
      return;
    }
    const existingPr = getPullRequestForDrift(db, drift.id);
    if (existingPr && existingPr.status === 'created') {
      redirect(res, withNotice(`/changes/${drift.id}`, 'A pull request already exists for this fix.'));
      return;
    }
    const existingJob = activeJobFor(db, auth.user.id, 'create_pr', 'driftId', drift.id);
    if (existingJob) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'Pull request creation is already running.'));
      return;
    }
    enqueueJob(db, {
      userId: auth.user.id,
      type: 'create_pr',
      payload: { driftId: drift.id },
      dedupeKey: `pr:${drift.id}`,
    });
    redirect(res, withNotice(`/changes/${drift.id}`, 'Creating a draft pull request. Nothing is merged.'));
  });

  router.post('/changes/:id/refresh-pr', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    await readForm(req, auth);
    const drift = requireDrift(auth.user.id, ctx.params.id);
    const pullRequest = getPullRequestForDrift(db, drift.id);
    if (!pullRequest || !pullRequest.number) {
      redirect(res, withNotice(`/changes/${drift.id}`, 'No pull request to refresh.', 'danger'));
      return;
    }
    enqueueJob(db, {
      userId: auth.user.id,
      type: 'refresh_pr',
      payload: { pullRequestId: pullRequest.id },
      dedupeKey: `refresh:${pullRequest.id}`,
    });
    redirect(res, withNotice(`/changes/${drift.id}`, 'Refreshing pull request state from GitHub.'));
  });

  router.get('/changes/:id/artifact/:name', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const drift = requireDrift(auth.user.id, ctx.params.id);
    const allowed = new Set(['packet.json', 'decision.json', 'agent.log', 'run.json']);
    if (!allowed.has(ctx.params.name)) throw new HttpError(404, 'artifact not found');
    const path = join(config.dataDir, 'runs', drift.repo_id, drift.id, ctx.params.name);
    try {
      const content = await readFile(path, 'utf8');
      sendText(res, 200, content.slice(0, 512 * 1024), 'text/plain; charset=utf-8');
    } catch {
      throw new HttpError(404, 'artifact has not been written yet');
    }
  });

  // ---------------------------------------------------------- pulls/settings

  router.get('/prs', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    render(req, res, auth, {
      title: 'Pull requests',
      active: 'prs',
      url: ctx.url,
      content: renderPulls({ rows: pullRequestsForUser(db, auth.user.id) }),
    });
  });

  router.get('/settings', (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    const settings = userSettings(db, auth.user.id);
    const userAgentCmd = config.allowLocalAuth ? settings.agent_cmd : null;
    let writable = false;
    try { accessSync(config.dataDir, fsConstants.W_OK); writable = true; } catch { writable = false; }
    render(req, res, auth, {
      title: 'Settings',
      active: 'settings',
      url: ctx.url,
      content: renderSettings({
        config,
        githubReady,
        githubMissing,
        userAgentCmd,
        effectiveAgentCmd: userAgentCmd ?? config.agentCmd,
        canEditAgent: config.allowLocalAuth,
        csrf: auth.csrf,
        jobs: recentJobs(db, auth.user.id, 20),
        dataDirWritable: writable,
      }),
    });
  });

  router.post('/settings/agent', async (req, res, ctx) => {
    const auth = pageAuth(req, res, ctx.url);
    if (!auth) return;
    if (!config.allowLocalAuth) throw new HttpError(403, 'per-account agent commands require local auth');
    const body = await readForm(req, auth);
    const raw = (body.agentCmd ?? '').trim();
    if (raw.length > 300 || /[\n\r\u0000]/.test(raw)) {
      redirect(res, withNotice('/settings', 'Agent command must be a single line under 300 characters.', 'danger'));
      return;
    }
    setUserAgentCmd(db, auth.user.id, raw.length === 0 ? null : raw);
    redirect(res, withNotice('/settings', raw.length === 0 ? 'Agent override cleared.' : 'Agent command saved for your account.'));
  });

  // ------------------------------------------------------------------- json

  router.get('/api/jobs/:id', (req, res, ctx) => {
    const auth = authFromRequest(db, req, config.secret);
    if (!auth) {
      sendJson(res, 401, { error: 'authentication required' });
      return;
    }
    const job = jobScoped(db, auth.user.id, ctx.params.id);
    if (!job) {
      sendJson(res, 404, { error: 'job not found' });
      return;
    }
    sendJson(res, 200, {
      id: job.id,
      type: job.type,
      status: job.status,
      progress: job.progress,
      message: job.message,
      error: job.error,
      attempt: job.attempt,
      maxAttempts: job.max_attempts,
      result: parseResult(job.result),
    });
  });

  router.get('/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, githubApp: githubReady, agent: config.agentCmd !== null });
  });

  // --------------------------------------------------------------- runner

  // A runner fetches the full job (baseline + contracts) with its per-job
  // token. GitHub repository_dispatch carries only this small envelope so it
  // never hits GitHub's payload-size limit.
  router.get('/api/runner/jobs/:id', (req, res, ctx) => {
    const job = getJob(db, ctx.params.id);
    if (!job || job.type !== 'dispatch_runner') {
      sendJson(res, 404, { error: 'runner job not found' });
      return;
    }
    const authHeader = String(req.headers.authorization ?? '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerToken = req.headers['x-driftlock-job-token'];
    const provided = bearer ?? (typeof headerToken === 'string' ? headerToken : null);
    if (!tokenMatches(deriveJobToken(config.secret, job.id), provided)) {
      sendJson(res, 401, { error: 'invalid runner token' });
      return;
    }
    const stored = runnerJobFromRow(job);
    if (!stored) {
      sendJson(res, 404, { error: 'runner job is not available' });
      return;
    }
    if (isExpired(stored.expiresAt)) {
      sendJson(res, 410, { error: 'runner job has expired' });
      return;
    }
    sendJson(res, 200, stored.job);
  });

  // Runners sign their result with the per-job token. The server derives the
  // same token from its secret, so the master secret never leaves the server.
  router.post('/api/runner/callback', async (req, res) => {
    const raw = await readRawBody(req, 10 * 1024 * 1024);
    const body = raw.toString('utf8');
    const headerJob = req.headers[RUNNER_JOB_HEADER];
    const jobId = typeof headerJob === 'string' ? headerJob : '';
    if (!jobId) {
      sendJson(res, 400, { error: 'missing runner job header' });
      return;
    }
    const job = getJob(db, jobId);
    if (!job || job.type !== 'dispatch_runner') {
      sendJson(res, 404, { error: 'runner job not found' });
      return;
    }
    const signature = req.headers[RUNNER_SIGNATURE_HEADER];
    if (!verifyWithToken(deriveJobToken(config.secret, job.id), body, typeof signature === 'string' ? signature : null)) {
      sendJson(res, 401, { error: 'invalid signature' });
      return;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    const result = parseRunnerResult(parsed);
    if (!result) {
      sendJson(res, 400, { error: 'invalid runner result' });
      return;
    }
    try {
      const outcome = applyRunnerResult(db, job, result);
      if (config.autopilot && outcome.proven) {
        const rem = db.prepare('SELECT * FROM remediations WHERE id = ?').get(outcome.remediationId) as Record<string, unknown> | undefined;
        if (rem) {
          const repoRow = db.prepare('SELECT * FROM repos WHERE id = ?').get(String(rem.repo_id)) as Record<string, unknown> | undefined;
          const existingPr = db.prepare('SELECT id FROM pull_requests WHERE remediation_id = ?').get(outcome.remediationId);
          if (repoRow && !existingPr && repoRow.source === 'github' && repoRow.installation_id) {
            enqueueJob(db, { userId: String(rem.user_id), type: 'create_pr', payload: { driftId: String(rem.drift_id) }, dedupeKey: `pr:${String(rem.drift_id)}` });
          }
        }
      }
      sendJson(res, 200, { ok: true, ...outcome });
    } catch (error) {
      sendJson(res, 409, { error: error instanceof Error ? error.message : String(error) });
    }
  });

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

  // ---------------------------------------------------------------- assets

  router.get('/assets/:name', async (_req, res, ctx) => {
    const type = ASSET_TYPES[ctx.params.name];
    if (!type) throw new HttpError(404, 'asset not found');
    const path = join(import.meta.dirname, 'assets', ctx.params.name);
    const content = await readFile(path);
    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.end(content);
  });

  const handler: AppHandler = async (req, res) => {
    securityHeaders(res, config.production);
    const url = new URL(req.url ?? '/', config.publicUrl);
    try {
      const match = router.match(req.method ?? 'GET', url.pathname);
      if (!match) {
        throw new HttpError(404, 'page not found');
      }
      await match.handler(req, res, {
        url,
        method: req.method ?? 'GET',
        params: match.params,
        cookies: parseCookies(req.headers.cookie),
      });
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        renderErrorPage(req, res, error.status, error.message);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error('[driftlock] request failed:', message);
      renderErrorPage(req, res, 500, 'The request failed. The server logged the details.');
    }
  };

  return handler;
}

function agentConfiguredFor(db: Database, config: WebConfig, userId: string): boolean {
  const override = config.allowLocalAuth ? userSettings(db, userId).agent_cmd : null;
  if ((override ?? config.agentCmd) !== null) return true;
  const modelName = process.env['OPENAI_MODEL'] ?? process.env['DRIFTLOCK_MODEL'] ?? null;
  const hasModelKey = Boolean(process.env['OPENAI_API_KEY']?.trim());
  return hasModelKey && Boolean(modelName);
}

function parseResult(text: string | null): unknown {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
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

function listInstallations(db: Database, userId: string): GithubInstallation[] {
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
async function syncInstallations(
  db: Database,
  userId: string,
  token: string | null,
): Promise<GithubInstallation[]> {
  const existing = listInstallations(db, userId);
  if (existing.length > 0 || token === null) return existing;
  try {
    for (const installation of await fetchUserInstallations(token)) {
      upsertInstallation(db, userId, installation);
    }
  } catch (error) {
    console.error('[driftlock] installation lookup failed:', error instanceof Error ? error.message : error);
  }
  return listInstallations(db, userId);
}

function upsertInstallation(db: Database, userId: string, installation: GithubInstallation): string {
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

function upsertRepo(db: Database, dataDir: string, userId: string, input: {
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
