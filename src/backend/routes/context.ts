import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database, DriftRow, RepoRow } from '../db.ts';
import { getDriftForUser, repoById, userSettings } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { githubAppReady, githubMissingSetting, managedAiReady } from '../config.ts';
import { oauthTokenFor } from '../auth.ts';
import { constantTimeEqual, decryptSecret } from '../crypto.ts';
import {
  HttpError,
  parseForm,
  readRawBody,
} from '../http.ts';
import { getByokCredential, getWorkspaceAiSettings } from '../ai/credentials.ts';
import type { DriftFilter } from '../queries.ts';
import { backendLog, type OpsLogger } from '../opsLog.ts';
import type { DatabaseReadiness } from '../pg.ts';

export function isHttps(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

export function secureCookies(config: WebConfig): boolean {
  return config.production || isHttps(config.publicUrl);
}

export async function readApiBody(req: IncomingMessage): Promise<Record<string, string>> {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim();
  const raw = await readRawBody(req, 64 * 1024);
  if (type === 'application/json') {
    let parsed: unknown;
    try { parsed = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'invalid JSON body'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'JSON body must be an object');
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') out[key] = value;
      else if (typeof value === 'boolean' || typeof value === 'number') out[key] = String(value);
    }
    return out;
  }
  if (type === 'application/x-www-form-urlencoded') return parseForm(raw);
  throw new HttpError(415, 'expected JSON or form body');
}

export function parseDriftFilter(value: string | null): DriftFilter {
  if (value === 'breaking' || value === 'affected' || value === 'needs_review' || value === 'not_affected' || value === 'attention' || value === 'proven') return value;
  return 'all';
}

export interface AppContext {
  db: Database;
  config: WebConfig;
  githubReady: boolean;
  githubMissing: string[];
  secure: boolean;
  /** Structured operational logger for route-level events. */
  log: OpsLogger;
  /** True once a shutdown signal has begun draining this process. */
  isShuttingDown(): boolean;
  oauthTokenForUser(userId: string): Promise<string | null>;
  requireRepo(userId: string, repoId: string): Promise<RepoRow>;
  requireDrift(userId: string, driftId: string): Promise<DriftRow>;
  mapDrift(row: Record<string, unknown>): DriftRow;
}

export interface AppContextOptions {
  log?: OpsLogger;
  isShuttingDown?: () => boolean;
}

/**
 * Shared readiness contract for /api/v1/healthz and legacy /healthz. The
 * probe itself is bounded by the pool's health-query timeout, so an outage
 * answers 503 quickly instead of hanging the event loop or queueing behind
 * normal traffic.
 */
export interface HealthEvaluation {
  status: number;
  body: Record<string, unknown>;
  readiness: DatabaseReadiness | null;
}

export async function evaluateHealth(
  db: Database,
  options: { shuttingDown?: boolean } = {},
): Promise<HealthEvaluation> {
  if (options.shuttingDown) {
    return {
      status: 503,
      readiness: null,
      body: {
        ok: false,
        service: 'inifore-backend',
        apiVersion: 1,
        database: 'unknown',
        ready: false,
        status: 'shutting_down',
        error: 'shutting down',
      },
    };
  }
  let readiness: DatabaseReadiness;
  try {
    readiness = await db.checkReadiness();
  } catch {
    // checkReadiness reports outages as values; a throw means the runtime
    // itself failed, which still must not read as healthy.
    readiness = { ready: false, reachable: false, schemaReady: false, reason: 'database_unavailable', pool: { total: 0, idle: 0, waiting: 0 } };
  }
  const pool = readiness.pool;
  if (!readiness.ready && readiness.reason === 'schema_missing') {
    return {
      status: 503,
      readiness,
      body: {
        ok: false,
        service: 'inifore-backend',
        apiVersion: 1,
        database: 'ok',
        schema: 'missing',
        ready: false,
        status: 'not_ready',
        pool,
        error: 'database schema not ready',
      },
    };
  }
  if (!readiness.ready) {
    return {
      status: 503,
      readiness,
      body: {
        ok: false,
        service: 'inifore-backend',
        apiVersion: 1,
        database: 'unavailable',
        schema: 'unknown',
        ready: false,
        status: 'unavailable',
        reason: readiness.reason,
        pool,
        error: 'database unavailable',
      },
    };
  }
  return {
    status: 200,
    readiness,
    body: {
      ok: true,
      service: 'inifore-backend',
      apiVersion: 1,
      database: 'ok',
      schema: 'ok',
      ready: true,
      status: 'ready',
      reason: 'ready',
      pool,
    },
  };
}

export function createAppContext(db: Database, config: WebConfig, options: AppContextOptions = {}): AppContext {
  const githubReady = githubAppReady(config);
  const githubMissing = githubMissingSetting(config);
  const secure = secureCookies(config);
  const log = options.log ?? backendLog;
  const isShuttingDown = options.isShuttingDown ?? ((): boolean => false);

  async function oauthTokenForUser(userId: string): Promise<string | null> {
    const encrypted = await oauthTokenFor(db, userId);
    if (!encrypted) return null;
    return decryptSecret(config.secret, encrypted);
  }

  async function requireRepo(userId: string, repoId: string): Promise<RepoRow> {
    const repo = await repoById(db, repoId);
    if (!repo || repo.user_id !== userId) throw new HttpError(404, 'repository not found');
    return repo;
  }

  async function requireDrift(userId: string, driftId: string): Promise<DriftRow> {
    const drift = await getDriftForUser(db, userId, driftId);
    if (!drift) throw new HttpError(404, 'change not found');
    return drift;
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

  return {
    db, config, githubReady, githubMissing, secure, log, isShuttingDown,
    oauthTokenForUser,
    requireRepo, requireDrift, mapDrift,
  };
}

export async function agentConfiguredFor(db: Database, config: WebConfig, userId: string): Promise<boolean> {
  const override = config.allowLocalAuth ? (await userSettings(db, userId)).agent_cmd : null;
  if ((override ?? config.agentCmd) !== null) return true;
  // Hosted AI (dashboard BYOK / Inifore-managed) resolves server-side with no
  // shell command, so it must count here or the action buttons stay disabled.
  const settings = await getWorkspaceAiSettings(db, userId);
  if (settings.mode === 'byok' && (await getByokCredential(db, config.secret, userId)) !== null) return true;
  if (settings.mode === 'managed' && managedAiReady(config)) return true;
  if (settings.mode === null) {
    if (managedAiReady(config)) return true;
    if ((await getByokCredential(db, config.secret, userId)) !== null) return true;
  }
  const modelName = process.env['OPENAI_MODEL'] ?? process.env['INIFORE_MODEL'] ?? process.env['DRIFTLOCK_MODEL'] ?? null;
  const hasModelKey = Boolean(process.env['OPENAI_API_KEY']?.trim());
  return hasModelKey && Boolean(modelName);
}

export function parseResult(text: string | null): unknown {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

