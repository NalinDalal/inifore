import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database, DriftRow } from '../db.ts';
import { repoById, userSettings } from '../db.ts';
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
  oauthTokenForUser(userId: string): string | null;
  requireRepo(userId: string, repoId: string): ReturnType<typeof repoById>;
  requireDrift(userId: string, driftId: string): DriftRow;
  mapDrift(row: Record<string, unknown>): DriftRow;
}

export function createAppContext(db: Database, config: WebConfig): AppContext {
  const githubReady = githubAppReady(config);
  const githubMissing = githubMissingSetting(config);
  const secure = secureCookies(config);

  function oauthTokenForUser(userId: string): string | null {
    const encrypted = oauthTokenFor(db, userId);
    if (!encrypted) return null;
    return decryptSecret(config.secret, encrypted);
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

  return {
    db, config, githubReady, githubMissing, secure,
    oauthTokenForUser,
    requireRepo, requireDrift, mapDrift,
  };
}

export function agentConfiguredFor(db: Database, config: WebConfig, userId: string): boolean {
  const override = config.allowLocalAuth ? userSettings(db, userId).agent_cmd : null;
  if ((override ?? config.agentCmd) !== null) return true;
  // Hosted AI (dashboard BYOK / Inifore-managed) resolves server-side with no
  // shell command, so it must count here or the action buttons stay disabled.
  const settings = getWorkspaceAiSettings(db, userId);
  if (settings.mode === 'byok' && getByokCredential(db, config.secret, userId) !== null) return true;
  if (settings.mode === 'managed' && managedAiReady(config)) return true;
  if (settings.mode === null) {
    if (managedAiReady(config)) return true;
    if (getByokCredential(db, config.secret, userId) !== null) return true;
  }
  const modelName = process.env['OPENAI_MODEL'] ?? process.env['INIFORE_MODEL'] ?? process.env['DRIFTLOCK_MODEL'] ?? null;
  const hasModelKey = Boolean(process.env['OPENAI_API_KEY']?.trim());
  return hasModelKey && Boolean(modelName);
}

export function parseResult(text: string | null): unknown {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

