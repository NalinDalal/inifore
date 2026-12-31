import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Database, JobRow } from './db.ts';
import {
  deleteRepoSource,
  getInvestigationForDrift,
  getPullRequestByIdForUser,
  getPullRequestForDrift,
  getRemediationForDrift,
  listRepoSources as listSources,
  removeRepoForUser,
  setRepoMonitoring,
  setUserAgentCmd,
  updateRepoSettings,
  upsertRepoSource,
  userSettings,
} from './db.ts';
import type { WebConfig } from './config.ts';
import { githubAppReady, managedAiReady, runnerModeEnabled } from './config.ts';
import { appendSetCookie, assertAllowedOrigin, HttpError, parseCookies, redirect, Router, securityHeaders, sendJson, sendText, serializeCookie } from './http.ts';
import { createApiAuth } from './apiAuth.ts';
import { agentConfiguredFor, createAppContext, evaluateHealth, parseDriftFilter, parseResult } from './routes/context.ts';
import { errorFields, isDatabaseAvailabilityError, backendLog, type OpsLogger } from './opsLog.ts';
import { createAiSettingsHelpers, registerAiSettingsRoutes } from './routes/aiSettings.ts';
import { registerGithubWebhookRoutes, syncInstallations, upsertInstallation } from './routes/github.ts';
import { upsertRepo } from './routes/github.ts';
import { enqueueJob } from './jobs.ts';
import { activeJobFor, activeJobForTarget } from './queries.ts';
import { loadInventory } from '../store.ts';
import { expandHomePath, git, isGitRepo, readWorkspaceFile } from './workspaces.ts';
import { kvDelete, kvGet, kvSet, parseImpacts, sourceRowId } from './pipeline/shared.ts';
import { authorizeUrl, exchangeOAuthCode, fetchInstallationRepos, fetchProfile, fetchUserInstallations, installUrl } from './github.ts';
import type { GithubInstallation, GithubRepoSummary } from './github.ts';
import { authFromRequest, clearOAuthStateCookie, createSession, destroySession, ensureLocalUser, oauthTokenFor, readOAuthStateCookie, setOAuthStateCookie, setSessionCookie, upsertGithubUser, userById } from './auth.ts';
import { constantTimeEqual, encryptSecret, randomToken } from './crypto.ts';
import { clearSessionCookie } from './auth.ts';
import { registerApiRoutes } from './routes/api.ts';
import {
  dashboardCounts,
  getDriftDetail,
  jobScoped,
  listDrift,
  pullRequestsForUser,
  recentJobs,
  repoSummaries,
} from './queries.ts';
import type { DriftListItem, RepoSummary } from './queries.ts';
import { driftChangeLine, driftHeadline } from '../shared/changeText.ts';

export type BackendHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

const DEV_FRONTEND_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);

function repoDto(summary: RepoSummary): Record<string, unknown> {
  const repo = summary.repo;
  return {
    id: repo.id,
    fullName: repo.full_name,
    source: repo.source,
    defaultBranch: repo.default_branch ?? 'main',
    monitoring: repo.monitoring,
    lastSyncedAt: repo.last_synced_at,
    lastSyncStatus: repo.last_sync_status,
    lastSyncError: repo.last_sync_error,
    providers: summary.providers,
    sources: summary.sources,
    changes: summary.changes,
    breaking: summary.breaking,
  };
}

function driftListDto(item: DriftListItem): Record<string, unknown> {
  return {
    id: item.drift.id,
    provider: item.drift.provider,
    severity: item.drift.severity,
    detectedAt: item.drift.detected_at,
    sourceKind: item.drift.source_kind,
    headline: driftHeadline(item.drift),
    changeLine: driftChangeLine(item.drift),
    classification: item.classification,
    investigationStatus: item.investigationStatus,
    remediationStatus: item.remediationStatus,
    hasPr: item.hasPr,
    impactCount: parseImpacts(item.drift.impacts).length,
    repoId: item.repo.id,
    repoFullName: item.repo.full_name,
  };
}

function jobDto(job: JobRow): Record<string, unknown> {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    message: job.message,
    error: job.error,
    attempt: job.attempt,
    maxAttempts: job.max_attempts,
    createdAt: job.created_at,
  };
}

function parseRecord(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

/**
 * Independent backend API handler. Serves only JSON (plus the existing
 * /api/ai, jobs, runner, and health routes mounted from the route modules).
 * No HTML pages: any client (web, CLI, desktop) talks to this contract.
 */
export interface BackendDeps {
  db: Database;
  config: WebConfig;
  /** Structured operational logger; defaults to the backend logger. */
  log?: OpsLogger;
  /** Reports whether a shutdown drain has begun; defaults to never. */
  isShuttingDown?: () => boolean;
}

export function createBackendHandler(deps: BackendDeps): BackendHandler {
  const { db, config } = deps;
  const log = deps.log ?? backendLog;
  const isShuttingDown = deps.isShuttingDown ?? ((): boolean => false);
  const router = new Router();
  const ctx = createAppContext(db, config, { log, isShuttingDown });
  const { requireApi, readApiSecured } = createApiAuth(db, config);
  const aiHelpers = createAiSettingsHelpers(ctx);
  const githubReady = githubAppReady(config);

  const automationInfo = (): { autoSyncMs: number; autopilot: boolean; localReposEnabled: boolean } => ({
    autoSyncMs: config.autoSyncMs,
    autopilot: config.autopilot,
    localReposEnabled: config.allowLocalRepos,
  });

  async function discoverySummaryFor(repoId: string): Promise<{
    providers: string[];
    selected: Array<{ provider: string; kind: string; label: string; resolution: string; origin: string; url: string; version: string | null }>;
    unresolved: Array<{ provider: string; reason: string }>;
    warnings: string[];
  } | null> {
    const value = await kvGet(db, repoId, 'discovery-status');
    const parsed = value !== null ? parseRecord(value) : null;
    if (!parsed) return null;
    const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    const selected = Array.isArray(parsed['selected'])
      ? parsed['selected'].filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)).slice(0, 20).map((item) => ({
        provider: String(item['provider'] ?? ''),
        kind: String(item['kind'] ?? ''),
        label: String(item['label'] ?? ''),
        resolution: String(item['resolution'] ?? ''),
        origin: String(item['origin'] ?? ''),
        url: String(item['url'] ?? ''),
        version: typeof item['version'] === 'string' ? item['version'] : null,
      }))
      : [];
    const unresolved = Array.isArray(parsed['unresolved'])
      ? parsed['unresolved'].filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)).slice(0, 20).map((item) => ({
        provider: String(item['provider'] ?? ''),
        reason: String(item['reason'] ?? ''),
      }))
      : [];
    return {
      providers: strings(parsed['providers']).slice(0, 20),
      selected,
      unresolved,
      warnings: strings(parsed['warnings']).slice(0, 20),
    };
  }

  router.get('/api/v1/healthz', async (_req, res) => {
    // Bounded readiness probe: 200 only when PostgreSQL is reachable and the
    // schema is present; outages and shutdown answer 503 with a reason.
    const health = await evaluateHealth(db, { shuttingDown: isShuttingDown() });
    sendJson(res, health.status, {
      ...health.body,
      githubApp: githubReady,
      managedAiReady: managedAiReady(config),
      localAuthEnabled: config.allowLocalAuth,
      localReposEnabled: config.allowLocalRepos,
    });
  });

  router.get('/api/v1/dashboard', async (req, res) => {
    const auth = await requireApi(req);
    const repos = await repoSummaries(db, auth.userId);
    const drift = await listDrift(db, auth.userId, { limit: 30, filter: 'attention' });
    const counts = await dashboardCounts(db, auth.userId);
    sendJson(res, 200, {
      counts,
      repos: repos.map(repoDto),
      attention: drift.map(driftListDto),
      provenFixes: drift.filter((item) => item.remediationStatus === 'proven').slice(0, 5).map(driftListDto),
      jobs: (await recentJobs(db, auth.userId, 6)).map(jobDto),
      agentConfigured: await agentConfiguredFor(db, config, auth.userId),
      githubReady,
      automation: automationInfo(),
    });
  });

  router.get('/api/v1/repos', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, { repos: (await repoSummaries(db, auth.userId)).map(repoDto) });
  });

  // Static segment must be registered before /repos/:id, otherwise the
  // parameter route captures "available" as a repository id.
  router.get('/api/v1/repos/available', async (req, res) => {
    const auth = await requireApi(req);
    const token = await ctx.oauthTokenForUser(auth.userId);
    if (!githubReady) { sendJson(res, 200, { installations: [], repos: [], githubReady: false, signInRequired: false }); return; }
    if (!token) { sendJson(res, 200, { installations: [], repos: [], githubReady: true, signInRequired: true }); return; }
    const installations = await syncInstallations(db, auth.userId, token);
    const collected: GithubRepoSummary[] = [];
    let error: string | null = null;
    for (const installation of installations.slice(0, 5)) {
      try {
        collected.push(...await fetchInstallationRepos(token, installation.id));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }
    sendJson(res, 200, { installations, repos: collected, githubReady: true, signInRequired: false, error });
  });

  router.get('/api/v1/repos/:id', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const summary = (await repoSummaries(db, auth.userId)).find((entry) => entry.repo.id === routeCtx.params.id);
    if (!summary) throw new HttpError(404, 'repository not found');
    const sources = (await listSources(db, summary.repo.id)).map((s) => ({
      id: s.id, provider: s.provider, kind: s.kind, label: s.label, url: s.url, origin: s.origin,
    }));
    const repo = summary.repo;
    const hasAgentApiKey = (await kvGet(db, repo.id, 'agent_api_key')) !== null;
    // Sanitized settings: non-secret values only; commands and keys are presence flags.
    const settings = {
      testCmd: repo.test_cmd,
      agentProvider: repo.agent_provider,
      agentModel: repo.agent_model,
      agentTimeoutMs: repo.agent_timeout_ms,
      maxRounds: repo.max_rounds,
      providerOverride: repo.provider_override,
      hasAgentCmd: Boolean(repo.agent_cmd),
      hasAgentApiKey,
    };
    const discovery = await discoverySummaryFor(summary.repo.id);
    const activeJob = await activeJobForTarget(db, auth.userId, 'repoId', summary.repo.id);
    sendJson(res, 200, {
      repo: { ...repoDto(summary), settings },
      settings,
      sources,
      discovery,
      activeJob,
      recentChanges: (await listDrift(db, auth.userId, { repoId: summary.repo.id, limit: 10 })).map(driftListDto),
    });
  });

  router.get('/api/v1/changes', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const filter = parseDriftFilter(routeCtx.url.searchParams.get('filter'));
    const limitRaw = Number.parseInt(routeCtx.url.searchParams.get('limit') ?? '100', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;
    sendJson(res, 200, { filter, items: (await listDrift(db, auth.userId, { filter, limit })).map(driftListDto) });
  });

  router.get('/api/v1/changes/:id', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const detail = await getDriftDetail(db, auth.userId, routeCtx.params.id);
    if (!detail) throw new HttpError(404, 'change not found');
    const impacts = await Promise.all(parseImpacts(detail.item.drift.impacts).map(async (impact) => {
      // Prefer the exact field-access line over the receiver binding line; the
      // contract snippet points at the binding, which is misleading for
      // multi-line accesses. Fall back to the stored snippet when the
      // workspace file is not available.
      const line = impact.field.line > 0 ? impact.field.line : impact.contract.line;
      let snippet = impact.field.snippet?.trim().slice(0, 200) || impact.contract.snippet.trim().slice(0, 200);
      if (!impact.field.snippet) {
        const content = await readWorkspaceFile(detail.item.repo.workspace, impact.contract.file);
        const sourceLine = content?.split('\n')[line - 1];
        if (typeof sourceLine === 'string' && sourceLine.trim().length > 0) snippet = sourceLine.trim().slice(0, 200);
      }
      return {
        file: impact.contract.file,
        line,
        field: impact.field.path,
        confidence: impact.confidence,
        snippet,
      };
    }));
    const report = parseRecord(detail.remediation?.report ?? null);
    const proof = parseRecord(JSON.stringify(report?.proof ?? null));
    const gates = Array.isArray(proof?.gates)
      ? (proof.gates as Array<Record<string, unknown>>).filter((g) => typeof g.name === 'string').map((g) => ({
        name: String(g.name), passed: g.passed === true, detail: typeof g.detail === 'string' ? g.detail : '',
      }))
      : [];
    const repoSummary = (await repoSummaries(db, auth.userId)).find((entry) => entry.repo.id === detail.item.repo.id);
    const repoPayload = repoSummary ? repoDto(repoSummary) : {
      id: detail.item.repo.id, fullName: detail.item.repo.full_name, source: detail.item.repo.source,
      defaultBranch: detail.item.repo.default_branch ?? 'main', monitoring: detail.item.repo.monitoring,
      lastSyncedAt: detail.item.repo.last_synced_at, lastSyncStatus: detail.item.repo.last_sync_status,
      lastSyncError: detail.item.repo.last_sync_error, providers: [], sources: 0, changes: 0, breaking: 0,
    };
    sendJson(res, 200, {
      drift: driftListDto(detail.item),
      repo: repoPayload,
      deterministic: { impacts },
      agentConfigured: await agentConfiguredFor(db, config, auth.userId),
      activeJob: await activeJobForTarget(db, auth.userId, 'driftId', detail.item.drift.id),
      ai: {
        investigation: detail.investigation ? {
          status: detail.investigation.status,
          classification: detail.investigation.classification,
          confidence: detail.investigation.confidence,
          summary: detail.investigation.summary,
        } : null,
      },
      remediation: detail.remediation ? {
        status: detail.remediation.status,
        proven: report?.proven === true,
        gates,
        changedFiles: Array.isArray(report?.changedFiles) ? report.changedFiles.filter((f): f is string => typeof f === 'string') : [],
        integrityPreserved: parseRecord(JSON.stringify(report?.integrity ?? null))?.preserved === true,
        diff: (detail.remediation.diff ?? '').slice(0, 20000),
        error: detail.remediation.error,
      } : null,
      pullRequest: detail.pullRequest ? {
        id: detail.pullRequest.id,
        status: detail.pullRequest.status,
        state: detail.pullRequest.state,
        url: detail.pullRequest.url,
        number: detail.pullRequest.number,
        branch: detail.pullRequest.branch,
        title: detail.pullRequest.title,
      } : null,
    });
  });

  router.get('/api/v1/pulls', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, {
      pulls: (await pullRequestsForUser(db, auth.userId)).map((row) => ({
        id: row.pr.id,
        number: row.pr.number,
        url: row.pr.url,
        title: row.pr.title,
        branch: row.pr.branch,
        status: row.pr.status,
        state: row.pr.state,
        error: row.pr.error,
        updatedAt: row.pr.updated_at,
        repoId: row.repo.id,
        repoFullName: row.repo.full_name,
        driftId: row.driftId,
        summary: row.summary,
      })),
    });
  });

  router.get('/api/v1/settings', async (req, res) => {
    const auth = await requireApi(req);
    const data = await aiHelpers.aiSettingsData(auth.userId);
    sendJson(res, 200, {
      githubReady,
      agentConfigured: await agentConfiguredFor(db, config, auth.userId),
      ai: {
        mode: data.mode,
        managedReady: data.managedReady,
        managedModel: data.managedModel,
        credentials: data.credentials,
        usage: data.usage,
      },
      apiKeys: data.apiKeys,
      automation: automationInfo(),
      agent: {
        canEdit: config.allowLocalAuth,
        hasOverride: config.allowLocalAuth ? (await userSettings(db, auth.userId)).agent_cmd !== null : false,
        serverConfigured: config.agentCmd !== null,
      },
    });
  });

  router.post('/api/v1/settings/agent', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    if (!config.allowLocalAuth) throw new HttpError(403, 'per-account agent commands require local auth');
    const raw = String(body.agentCmd ?? '').trim();
    if (raw.length > 300 || /[\n\r\u0000]/.test(raw)) throw new HttpError(400, 'Agent command must be a single line under 300 characters.');
    await setUserAgentCmd(db, auth.userId, raw.length === 0 ? null : raw);
    sendJson(res, 200, { ok: true, hasOverride: raw.length > 0 });
  });

  router.get('/api/v1/jobs/:id', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const job = await jobScoped(db, auth.userId, routeCtx.params.id);
    if (!job) throw new HttpError(404, 'job not found');
    sendJson(res, 200, {
      id: job.id, type: job.type, status: job.status, progress: job.progress,
      message: job.message, error: job.error, attempt: job.attempt,
      maxAttempts: job.max_attempts, result: parseResult(job.result),
    });
  });

  // ---- Authentication (backend-owned OAuth; session cookie or dl_live_ bearer) ----

  const frontendBase = (): string => config.frontendUrl;
  const safeFrontendPath = (value: string | null): string =>
    value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
  const AUTH_NEXT_COOKIE = 'dl_oauth_next';

  router.post('/api/v1/auth/local', async (req, res) => {
    if (!config.allowLocalAuth) throw new HttpError(404, 'local auth is disabled');
    assertAllowedOrigin(req, [config.publicUrl, config.frontendUrl, ...(config.production ? [] : ['http://127.0.0.1:5173', 'http://localhost:5173'])]);
    const user = await ensureLocalUser(db);
    const session = await createSession(db, user.id);
    setSessionCookie(res, session.token, ctx.secure);
    sendJson(res, 200, { ok: true, user: { id: user.id, login: user.login, name: user.name } });
  });

  router.get('/api/v1/auth/bootstrap', async (req, res, routeCtx) => {
    const token = routeCtx.url.searchParams.get('token');
    if (!config.bootstrapToken || !token || !constantTimeEqual(config.bootstrapToken, token)) {
      throw new HttpError(404, 'not found');
    }
    const user = await ensureLocalUser(db);
    const session = await createSession(db, user.id);
    setSessionCookie(res, session.token, ctx.secure);
    redirect(res, `${frontendBase()}${safeFrontendPath(routeCtx.url.searchParams.get('next'))}`);
  });

  router.get('/api/v1/auth/me', async (req, res) => {
    const auth = await requireApi(req);
    const user = await userById(db, auth.userId);
    if (!user) throw new HttpError(404, 'user not found');
    sendJson(res, 200, { user: { id: user.id, login: user.login, name: user.name, avatarUrl: user.avatar_url }, via: auth.viaKey ? 'api-key' : 'session', csrfToken: auth.viaKey ? null : auth.csrfToken });
  });

  router.get('/api/v1/auth/github', (req, res, routeCtx) => {
    if (!githubReady) throw new HttpError(503, 'GitHub OAuth is not configured');
    const next = safeFrontendPath(routeCtx.url.searchParams.get('next'));
    const state = randomToken(24);
    setOAuthStateCookie(res, state, ctx.secure);
    appendSetCookie(res, serializeCookie(AUTH_NEXT_COOKIE, next, { httpOnly: true, secure: ctx.secure, sameSite: 'Lax', maxAgeSeconds: 15 * 60 }));
    redirect(res, authorizeUrl(config.github.clientId ?? '', `${config.publicUrl}/api/v1/auth/github/callback`, state));
  });

  router.get('/api/v1/auth/github/callback', async (req, res, routeCtx) => {
    if (!githubReady) throw new HttpError(503, 'GitHub OAuth is not configured');
    const state = routeCtx.url.searchParams.get('state');
    const expected = readOAuthStateCookie(req);
    clearOAuthStateCookie(res, ctx.secure);
    const cookies = parseCookies(req.headers.cookie);
    const next = safeFrontendPath(cookies[AUTH_NEXT_COOKIE] ?? null);
    appendSetCookie(res, serializeCookie(AUTH_NEXT_COOKIE, '', { httpOnly: true, secure: ctx.secure, sameSite: 'Lax', maxAgeSeconds: 0 }));
    const fail = (msg: string): void => redirect(res, `${frontendBase()}/login?error=${encodeURIComponent(msg)}`);
    if (!state || !expected || !constantTimeEqual(state, expected)) { fail('Sign-in state did not match. Try again.'); return; }
    const code = routeCtx.url.searchParams.get('code');
    if (!code) { fail('GitHub did not return a code.'); return; }
    try {
      const token = await exchangeOAuthCode({
        clientId: config.github.clientId ?? '',
        clientSecret: config.github.clientSecret ?? '',
        code,
        redirectUri: `${config.publicUrl}/api/v1/auth/github/callback`,
      });
      const profile = await fetchProfile(token.accessToken);
      const user = await upsertGithubUser(db, profile, encryptSecret(config.secret, token.accessToken));
      const session = await createSession(db, user.id);
      setSessionCookie(res, session.token, ctx.secure);
      redirect(res, `${frontendBase()}${next}`);
    } catch (error) {
      log.error('oauth_failed', 'github oauth failed', { error });
      fail('GitHub sign-in failed. Check the App client configuration.');
    }
  });

  router.post('/api/v1/auth/logout', async (req, res) => {
    const auth = await requireApi(req, 'write');
    if (!auth.viaKey) {
      const supplied = String(req.headers['x-csrf-token'] ?? '');
      if (!supplied || auth.csrfToken === null || !constantTimeEqual(supplied, auth.csrfToken)) {
        throw new HttpError(403, 'invalid CSRF token');
      }
      const sessionAuth = await authFromRequest(db, req, config.secret);
      if (sessionAuth) await destroySession(db, sessionAuth.session.id);
      clearSessionCookie(res, ctx.secure);
    }
    sendJson(res, 200, { ok: true });
  });

  // ---- Repository management (writes) ----

  router.post('/api/v1/repos', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    if (!githubReady) throw new HttpError(503, 'GitHub App is not configured');
    const owner = (body.owner ?? '').trim();
    const name = (body.name ?? '').trim();
    const requestedBranch = (body.defaultBranch ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(name)) {
      throw new HttpError(400, 'Invalid repository name.');
    }
    const token = await ctx.oauthTokenForUser(auth.userId);
    if (!token) throw new HttpError(409, 'GitHub sign-in required to connect repositories. Sign in with GitHub first.');
    const installations = await fetchUserInstallations(token);
    let matched: { installation: GithubInstallation; repo: GithubRepoSummary } | null = null;
    for (const installation of installations) {
      let repos: GithubRepoSummary[];
      try { repos = await fetchInstallationRepos(token, installation.id); } catch { continue; }
      const repo = repos.find((c) => c.owner.toLowerCase() === owner.toLowerCase() && c.name.toLowerCase() === name.toLowerCase());
      if (repo) { matched = { installation, repo }; break; }
    }
    if (!matched) throw new HttpError(403, 'That repository is not accessible to your GitHub App installation.');
    // An explicit branch override lets a repo connect to a non-default branch
    // without changing repository settings on GitHub.
    const branch = requestedBranch || matched.repo.defaultBranch || 'main';
    const result = await db.transaction(async (tx) => {
      const installationRowId = await upsertInstallation(tx, auth.userId, matched.installation);
      return upsertRepo(tx, config.dataDir, auth.userId, {
        source: 'github', installationId: installationRowId,
        owner: matched.repo.owner, name: matched.repo.name, fullName: matched.repo.fullName,
        workspace: '', defaultBranch: branch,
      });
    });
    sendJson(res, result.existed ? 200 : 201, { repoId: result.repoId, existed: result.existed });
  });

  router.post('/api/v1/scan', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const repository = String(body.repository ?? '').trim();
    if (!repository || !repository.includes('/')) throw new HttpError(400, 'repository is required (owner/name)');
    const [owner, name] = repository.split('/');
    const repoRow = await db.get(
      'SELECT id FROM repos WHERE user_id = $1 AND owner = $2 AND name = $3 AND removed_at IS NULL',
      [auth.userId, owner, name],
    );
    if (!repoRow) throw new HttpError(404, 'connected repository not found for this account');
    await enqueueJob(db, { userId: auth.userId, type: 'sync_repo', payload: { repoId: String(repoRow.id) }, dedupeKey: `sync:${repoRow.id}` });
    sendJson(res, 202, { ok: true, queued: true });
  });

  router.post('/api/v1/repos/:id/sync', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: 'sync_repo', payload: { repoId: repo.id }, dedupeKey: `sync:${repo.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: enqueued.existing });
  });

  router.post('/api/v1/repos/:id/monitoring', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    const monitoring = body.monitoring === '1' || body.monitoring === 'true';
    await setRepoMonitoring(db, auth.userId, repo.id, monitoring);
    sendJson(res, 200, { monitoring });
  });

  router.delete('/api/v1/repos/:id', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    await removeRepoForUser(db, auth.userId, repo.id);
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/v1/repos/:id/sources', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    const url = (body.url ?? '').trim();
    const provider = (body.provider ?? '').trim();
    const kind = body.kind === 'changelog' || body.kind === 'docs' || body.kind === 'release' ? body.kind : 'spec';
    const label = (body.label ?? '').trim() || kind;
    if (!provider || !(url.startsWith('https://') || url.startsWith('http://'))) {
      throw new HttpError(400, 'A provider name and an http(s) URL are required.');
    }
    const sourceId = sourceRowId(provider, kind, label, repo.id, url);
    await upsertRepoSource(db, repo.id, { id: sourceId, provider, kind, label, url });
    sendJson(res, 201, { id: sourceId });
  });

  router.delete('/api/v1/repos/:id/sources/:sourceId', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    if (!(await deleteRepoSource(db, repo.id, routeCtx.params.sourceId))) throw new HttpError(404, 'source not found');
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/v1/repos/:id/settings', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    const text = (k: string, max = 500): string | null => {
      const v = (body[k] ?? '').trim();
      return v ? v.slice(0, max) : null;
    };
    const num = (k: string, min: number, max: number): number | null => {
      const v = (body[k] ?? '').trim();
      if (!v) return null;
      const n = Number.parseInt(v, 10);
      return !Number.isFinite(n) || n < min || n > max ? Number.NaN : n;
    };
    const agentTimeoutMs = num('agent_timeout_ms', 1000, 60 * 60 * 1000);
    const maxRounds = num('max_rounds', 1, 10);
    if (Number.isNaN(agentTimeoutMs) || Number.isNaN(maxRounds)) throw new HttpError(400, 'Timeout or max rounds is out of range.');
    const providerOverride = text('provider_override', 1000);
    if (providerOverride && !/^https?:\/\//.test(providerOverride) && !providerOverride.startsWith('file://')) {
      throw new HttpError(400, 'Provider override must be an http(s) or file:// URL.');
    }
    const agentApiKey = text('agent_api_key', 1000);
    await db.transaction(async (tx) => {
      if (agentApiKey) {
        const encrypted = encryptSecret(config.secret, agentApiKey);
        await kvSet(tx, repo.id, 'agent_api_key', encrypted);
      } else {
        await kvDelete(tx, repo.id, 'agent_api_key');
      }
      await updateRepoSettings(tx, auth.userId, repo.id, {
        test_cmd: text('test_cmd', 300),
        agent_cmd: text('agent_cmd', 500),
        agent_provider: text('agent_provider', 100),
        agent_model: text('agent_model', 200),
        agent_timeout_ms: agentTimeoutMs,
        max_rounds: maxRounds,
        provider_override: providerOverride,
      });
    });
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/v1/repos/:id/endpoints', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const repo = await ctx.requireRepo(auth.userId, routeCtx.params.id);
    const q = (routeCtx.url.searchParams.get('q') ?? '').trim().slice(0, 200);
    if (!q) { sendJson(res, 200, { q, total: 0, results: [] }); return; }
    const inventory = await loadInventory(join(config.dataDir, 'runs', repo.id)) ?? await loadInventory(repo.workspace);
    const needle = q.toLowerCase();
    const all = (inventory?.findings ?? []).filter((f) => {
      const hay = `${f.provider ?? ''} ${f.target ?? ''} ${f.pattern} ${f.file} ${f.snippet} ${f.detail}`.toLowerCase();
      return hay.includes(needle);
    });
    sendJson(res, 200, {
      q, total: all.length,
      results: all.slice(0, 100).map((f) => ({ provider: f.provider, target: f.target, pattern: f.pattern, file: f.file, line: f.line, snippet: f.snippet, detail: f.detail })),
    });
  });

  // ---- Change actions (writes) ----

  router.post('/api/v1/changes/:id/investigate', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const drift = await ctx.requireDrift(auth.userId, routeCtx.params.id);
    if (!(await agentConfiguredFor(db, config, auth.userId))) {
      throw new HttpError(409, 'No AI provider is configured. Add BYOK or managed AI in Settings before investigating.');
    }
    const existing = await activeJobFor(db, auth.userId, 'investigate', 'driftId', drift.id);
    if (existing) { sendJson(res, 200, { jobId: existing.id, existing: true }); return; }
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: 'investigate', payload: { driftId: drift.id }, dedupeKey: `investigate:${drift.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: false });
  });

  router.post('/api/v1/changes/:id/remediate', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const drift = await ctx.requireDrift(auth.userId, routeCtx.params.id);
    const investigation = await getInvestigationForDrift(db, drift.id);
    if (!investigation || investigation.classification !== 'affected') {
      throw new HttpError(409, 'Remediation requires an investigation that classified this change as affected.');
    }
    if (!(await agentConfiguredFor(db, config, auth.userId))) {
      throw new HttpError(409, 'No AI provider is configured. Add BYOK or managed AI in Settings.');
    }
    const jobType = runnerModeEnabled(config) ? 'dispatch_runner' : 'remediate';
    const existing = await activeJobFor(db, auth.userId, jobType, 'driftId', drift.id);
    if (existing) { sendJson(res, 200, { jobId: existing.id, existing: true }); return; }
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: jobType, payload: { driftId: drift.id }, dedupeKey: `remediate:${drift.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: false });
  });

  router.post('/api/v1/changes/:id/create-pr', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const drift = await ctx.requireDrift(auth.userId, routeCtx.params.id);
    const detail = await getDriftDetail(db, auth.userId, drift.id);
    const repo = detail?.item.repo;
    if (!repo) throw new HttpError(404, 'repository not found');
    const remediation = await getRemediationForDrift(db, drift.id);
    if (!remediation || remediation.status !== 'proven') {
      throw new HttpError(409, 'A pull request requires a proven remediation.');
    }
    if (repo.source !== 'github' || !repo.installation_id) {
      throw new HttpError(409, 'Connect this repository through GitHub to open a pull request.');
    }
    if (!githubReady) throw new HttpError(503, 'GitHub App is not configured on this server.');
    const existingPr = await getPullRequestForDrift(db, drift.id);
    if (existingPr && existingPr.status === 'created') {
      sendJson(res, 200, { pullRequest: { id: existingPr.id, number: existingPr.number, url: existingPr.url, branch: existingPr.branch, status: existingPr.status, state: existingPr.state }, existing: true });
      return;
    }
    const existingJob = await activeJobFor(db, auth.userId, 'create_pr', 'driftId', drift.id);
    if (existingJob) { sendJson(res, 200, { jobId: existingJob.id, existing: true }); return; }
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: 'create_pr', payload: { driftId: drift.id }, dedupeKey: `pr:${drift.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: false });
  });

  router.post('/api/v1/changes/:id/refresh-pr', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const drift = await ctx.requireDrift(auth.userId, routeCtx.params.id);
    const pullRequest = await getPullRequestForDrift(db, drift.id);
    if (!pullRequest || !pullRequest.number) {
      throw new HttpError(409, 'No pull request to refresh.');
    }
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: 'refresh_pr', payload: { pullRequestId: pullRequest.id }, dedupeKey: `refresh:${pullRequest.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: enqueued.existing });
  });

  router.post('/api/v1/pulls/:id/refresh', async (req, res, routeCtx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const row = await getPullRequestByIdForUser(db, routeCtx.params.id, auth.userId);
    if (!row) throw new HttpError(404, 'pull request not found');
    const enqueued = await enqueueJob(db, { userId: auth.userId, type: 'refresh_pr', payload: { pullRequestId: row.id }, dedupeKey: `refresh:${row.id}` });
    sendJson(res, 202, { jobId: enqueued.id, existing: enqueued.existing });
  });

  // ---- Real-time events (SSE): job progress snapshots + changes ----
  // Clients reconnect freely; backend work never depends on a connection.

  router.get('/api/v1/events', async (req, res) => {
    const auth = await requireApi(req);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    const send = (event: string, data: unknown): void => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const snapshot = async (): Promise<Array<Record<string, unknown>>> => (await recentJobs(db, auth.userId, 10)).map(jobDto);
    const initialJobs = await snapshot();
    send('snapshot', { jobs: initialJobs });
    const seen = new Map<string, string>();
    for (const job of initialJobs) seen.set(String(job.id), `${job.status}:${job.progress}`);
    const timer = setInterval(() => {
      void (async () => {
        try {
          for (const job of await snapshot()) {
            const key = `${job.id}`;
            const sig = `${job.status}:${job.progress}:${job.message}`;
            if (seen.get(key) !== sig) {
              seen.set(key, sig);
              send('job', job);
            }
          }
        } catch { /* client gone; cleanup via close handler */ }
      })();
    }, 1000);
    const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* ignore */ } }, 15000);
    const cleanup = (): void => { clearInterval(timer); clearInterval(heartbeat); };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  router.get('/api/v1/github/install-url', async (req, res) => {
    const auth = await requireApi(req);
    void auth;
    if (!githubReady || !config.github.appSlug) throw new HttpError(503, 'GitHub App is not configured');
    sendJson(res, 200, { url: installUrl(config.github.appSlug, randomToken(16)), appSlug: config.github.appSlug });
  });

  const handleInstallCallback = async (req: IncomingMessage, res: ServerResponse, routeCtx: { url: URL }): Promise<void> => {
    const auth = await authFromRequest(db, req, config.secret);
    if (!auth) { redirect(res, `${config.frontendUrl}/#/login`); return; }
    const raw = routeCtx.url.searchParams.get('installation_id');
    const installationId = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if (!Number.isFinite(installationId)) { redirect(res, `${config.frontendUrl}/#/repos`); return; }
    const token = await oauthTokenFor(db, auth.user.id);
    if (!token) { redirect(res, `${config.frontendUrl}/#/login`); return; }
    try {
      const installations = await fetchUserInstallations(token);
      const found = installations.find((installation) => installation.id === installationId);
      if (!found) { redirect(res, `${config.frontendUrl}/#/repos`); return; }
      await upsertInstallation(db, auth.user.id, found);
    } catch (error) {
      log.error('install_callback_failed', 'github installation callback failed', { error });
    }
    redirect(res, `${config.frontendUrl}/#/repos`);
  };
  router.get('/api/v1/github/install/callback', handleInstallCallback);
  router.get('/github/install/callback', handleInstallCallback);

  router.post('/api/v1/repos/local', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    if (!config.allowLocalRepos) throw new HttpError(404, 'local repositories are disabled');
    const rawPath = (body.path ?? '').trim();
    const expanded = expandHomePath(rawPath);
    if (!expanded || !isAbsolute(expanded)) {
      throw new HttpError(400, 'Enter a full path to a project folder (for example /Users/you/projects/my-app or ~/projects/my-app).');
    }
    const workspace = resolve(expanded);
    if (!existsSync(workspace)) throw new HttpError(400, `That folder does not exist: ${workspace}`);
    if (!(await isGitRepo(workspace))) throw new HttpError(400, 'That folder is not a git repository yet. Run “git init” in it, then try again. Inifore needs git to verify fixes.');
    let branch = 'main';
    try { branch = (await git(workspace, ['symbolic-ref', '--short', 'HEAD'])).trim() || 'main'; } catch { /* detached HEAD is fine */ }
    const name = (body.name ?? '').trim() || basename(workspace);
    const result = await upsertRepo(db, config.dataDir, auth.userId, {
      source: 'local', installationId: null, owner: 'local', name, fullName: name, workspace, defaultBranch: branch,
    });
    sendJson(res, result.existed ? 200 : 201, { repoId: result.repoId, existed: result.existed });
  });

  router.get('/api/v1/changes/:id/artifacts/:name', async (req, res, routeCtx) => {
    const auth = await requireApi(req);
    const drift = await ctx.requireDrift(auth.userId, routeCtx.params.id);
    const allowed = new Set(['packet.json', 'decision.json', 'agent.log', 'run.json']);
    if (!allowed.has(routeCtx.params.name)) throw new HttpError(404, 'artifact not found');
    const path = join(config.dataDir, 'runs', drift.repo_id, drift.id, routeCtx.params.name);
    try {
      const content = await readFile(path, 'utf8');
      sendText(res, 200, content.slice(0, 512 * 1024), 'text/plain; charset=utf-8');
    } catch {
      throw new HttpError(404, 'artifact has not been written yet');
    }
  });

  // Existing JSON surfaces, mounted unchanged: AI settings/keys API,
  // jobs polling, health, the signed runner protocol, and GitHub webhooks.
  registerAiSettingsRoutes(router, ctx, aiHelpers);
  registerApiRoutes(router, ctx);
  registerGithubWebhookRoutes(router, ctx);

  const allowedOrigin = (req: IncomingMessage): string | null => {
    const origin = String(req.headers['origin'] ?? '');
    const frontendOrigin = (() => { try { return new URL(config.frontendUrl).origin; } catch { return config.frontendUrl; } })();
    if (origin === frontendOrigin || origin === config.publicUrl) return origin;
    if (!config.production && DEV_FRONTEND_ORIGINS.has(origin)) return origin;
    return null;
  };

  const handler: BackendHandler = async (req, res) => {
    securityHeaders(res, config.production);
    const origin = allowedOrigin(req);
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      if (origin) {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-CSRF-Token');
        res.setHeader('Access-Control-Max-Age', '600');
      }
      res.statusCode = 204;
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', config.publicUrl);
    // Once shutdown begins, new work is refused while in-flight requests and
    // the health endpoints keep their bounded drain behavior.
    if (
      isShuttingDown()
      && url.pathname !== '/api/v1/healthz'
      && url.pathname !== '/healthz'
    ) {
      sendJson(res, 503, { error: 'shutting down', status: 'shutting_down' });
      return;
    }
    try {
      const match = router.match(req.method ?? 'GET', url.pathname);
      if (!match) throw new HttpError(404, 'route not found');
      await match.handler(req, res, {
        url,
        method: req.method ?? 'GET',
        params: match.params,
        cookies: {},
      });
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      // A database outage is reported as 503 (retryable), never as a generic
      // 500; everything else stays a 500 with a redacted structured log line.
      if (isDatabaseAvailabilityError(error)) {
        log.error('request_failed', 'request failed: database unavailable', {
          method: req.method ?? 'GET',
          path: url.pathname,
          ...errorFields(error),
        });
        sendJson(res, 503, { error: 'database unavailable' });
        return;
      }
      log.error('request_failed', 'request failed', {
        method: req.method ?? 'GET',
        path: url.pathname,
        ...errorFields(error),
      });
      sendJson(res, 500, { error: 'The request failed. The server logged the details.' });
    }
  };

  return handler;
}
