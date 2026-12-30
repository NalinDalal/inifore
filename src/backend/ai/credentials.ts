import { decryptSecret, encryptSecret, hashToken, randomToken } from '../crypto.ts';
import { newId, nowIso } from '../db.ts';
import type { Database } from '../db.ts';
import type { WebConfig } from '../config.ts';
import type { ModelAdapter, ModelUsage } from '../../agent/model/types.ts';
import { redactUnknown } from '../../security/redact.ts';
import { allowedBaseUrl, createProviderAdapter, UsageRecordingAdapter } from './adapters.ts';
import type { AiCredentialRecord, AiMode, AiProvider, AiUsageSummary, ResolvedAi, UsageContext } from './types.ts';

export function isAiProvider(value: unknown): value is AiProvider {
  return value === 'openai' || value === 'anthropic' || value === 'openai_compatible';
}

export function isAiMode(value: unknown): value is AiMode {
  return value === 'managed' || value === 'byok';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toCredentialRecord(row: Record<string, unknown>, apiKey?: string): AiCredentialRecord {
  return {
    id: String(row['id']),
    userId: String(row['user_id']),
    repoId: row['repo_id'] === null ? null : String(row['repo_id']),
    provider: isAiProvider(row['provider']) ? row['provider'] : 'openai',
    model: String(row['model']),
    baseUrl: row['base_url'] === null ? null : String(row['base_url']),
    lastTestedAt: row['last_tested_at'] === null ? null : String(row['last_tested_at']),
    lastTestStatus: row['last_test_status'] === null ? null : String(row['last_test_status']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    ...(apiKey !== undefined ? { apiKey } : {}),
  };
}

/** Returns the record without the decrypted key, safe for API responses and views. */
export function publicCredential(record: AiCredentialRecord): AiCredentialRecord {
  const { apiKey: _ignored, ...rest } = record;
  return rest;
}

export interface SaveByokInput {
  userId: string;
  repoId?: string | null;
  provider: AiProvider;
  model: string;
  apiKey: string;
  baseUrl?: string | null;
  secret: string;
}

/** Encrypts with the existing AES-256-GCM helper; never stores plaintext keys. */
export async function saveByokCredential(db: Database, input: SaveByokInput): Promise<AiCredentialRecord> {
  if (!isAiProvider(input.provider)) throw new Error('unsupported AI provider');
  const key = input.apiKey.trim();
  const model = input.model.trim();
  if (key.length < 8 || key.length > 4096) throw new Error('API key must be between 8 and 4096 characters');
  if (model.length === 0 || model.length > 200) throw new Error('model is required (max 200 characters)');
  const baseUrl = input.baseUrl?.trim() ? allowedBaseUrl(input.baseUrl.trim(), '') : null;
  const encrypted = encryptSecret(input.secret, key);
  const now = nowIso();
  const repoId = input.repoId ?? null;
  const existing = await db.get(
    'SELECT id FROM ai_credentials WHERE user_id = $1 AND repo_id IS NOT DISTINCT FROM $2',
    [input.userId, repoId],
  );
  if (existing) {
    await db.run(
      `UPDATE ai_credentials SET provider = $1, model = $2, base_url = $3, api_key = $4, updated_at = $5,
         last_tested_at = NULL, last_test_status = NULL
       WHERE id = $6 AND user_id = $7`,
      [input.provider, model, baseUrl, encrypted, now, String(existing['id']), input.userId],
    );
    return (await getCredentialById(db, input.secret, input.userId, String(existing['id'])))!;
  }
  const id = newId('aic');
  await db.run(
    `INSERT INTO ai_credentials (id, user_id, repo_id, provider, model, base_url, api_key, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, input.userId, repoId, input.provider, model, baseUrl, encrypted, now, now],
  );
  return (await getCredentialById(db, input.secret, input.userId, id))!;
}

export async function getCredentialById(db: Database, secret: string, userId: string, id: string): Promise<AiCredentialRecord | null> {
  const row = await db.get('SELECT * FROM ai_credentials WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!isRecord(row)) return null;
  const decrypted = decryptSecret(secret, String(row['api_key']));
  if (decrypted === null) return null;
  return toCredentialRecord(row, decrypted);
}

/** Repo-scoped credential wins over the workspace-level credential. */
export async function getByokCredential(db: Database, secret: string, userId: string, repoId: string | null = null): Promise<AiCredentialRecord | null> {
  if (repoId) {
    const repoRow = await db.get('SELECT * FROM ai_credentials WHERE user_id = $1 AND repo_id = $2', [userId, repoId]);
    if (isRecord(repoRow)) {
      const key = decryptSecret(secret, String(repoRow['api_key']));
      if (key !== null) return toCredentialRecord(repoRow, key);
    }
  }
  const row = await db.get('SELECT * FROM ai_credentials WHERE user_id = $1 AND repo_id IS NULL', [userId]);
  if (!isRecord(row)) return null;
  const key = decryptSecret(secret, String(row['api_key']));
  return key === null ? null : toCredentialRecord(row, key);
}

export async function listByokCredentials(db: Database, userId: string): Promise<AiCredentialRecord[]> {
  const rows = await db.all('SELECT * FROM ai_credentials WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
  return rows.filter(isRecord).map((row) => publicCredential(toCredentialRecord(row)));
}

export async function deleteByokCredential(db: Database, userId: string, id: string): Promise<boolean> {
  const result = await db.run('DELETE FROM ai_credentials WHERE id = $1 AND user_id = $2', [id, userId]);
  return result.changes > 0;
}

export async function recordCredentialTest(db: Database, userId: string, id: string, ok: boolean): Promise<void> {
  await db.run(
    'UPDATE ai_credentials SET last_tested_at = $1, last_test_status = $2 WHERE id = $3 AND user_id = $4',
    [nowIso(), ok ? 'ok' : 'failed', id, userId],
  );
}

export async function getWorkspaceAiSettings(db: Database, userId: string): Promise<{ mode: AiMode | null; managedModel: string | null }> {
  const row = await db.get('SELECT * FROM workspace_ai_settings WHERE user_id = $1', [userId]);
  if (!isRecord(row)) return { mode: null, managedModel: null };
  return {
    mode: isAiMode(row['mode']) ? row['mode'] : null,
    managedModel: row['managed_model'] === null ? null : String(row['managed_model']),
  };
}

export async function setWorkspaceAiMode(db: Database, userId: string, mode: AiMode | null, managedModel: string | null = null): Promise<void> {
  const model = managedModel?.trim() || null;
  if (model && model.length > 200) throw new Error('managed model is too long');
  await db.run(
    `INSERT INTO workspace_ai_settings (user_id, mode, managed_model, updated_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET mode = EXCLUDED.mode, managed_model = EXCLUDED.managed_model, updated_at = EXCLUDED.updated_at`,
    [userId, mode, model, nowIso()],
  );
}

/**
 * Mandatory audit write: callers await it after the mutation and before
 * responding, and persistence failures propagate. There are no best-effort
 * audit writes in the backend today.
 */
export async function recordAudit(
  db: Database,
  input: { userId: string; actor: string; action: string; targetType: string; targetId?: string | null; metadata?: Record<string, unknown> },
): Promise<void> {
  await db.run(
    `INSERT INTO audit_events (id, user_id, actor, action, target_type, target_id, metadata, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      newId('aud'),
      input.userId,
      input.actor,
      input.action,
      input.targetType,
      input.targetId ?? null,
      JSON.stringify(redactUnknown(input.metadata ?? {})),
      nowIso(),
    ],
  );
}

export async function listAuditEvents(
  db: Database,
  userId: string,
  limit = 30,
): Promise<Array<Record<string, unknown>>> {
  const capped = Math.max(1, Math.min(Math.floor(limit), 200));
  const rows = await db.all(
    `SELECT id, action, target_type, target_id, metadata, created_at
     FROM audit_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [userId, capped],
  );
  return rows.filter(isRecord);
}

export interface UsageRecordInput extends UsageContext {
  mode: 'managed' | 'byok';
  provider: string;
  model: string;
  usage?: ModelUsage;
  costUsd?: number;
  status: 'ok' | 'failed';
  errorCode?: string | null;
}

export async function recordAiUsage(db: Database, input: UsageRecordInput): Promise<void> {
  const inTokens = Math.max(0, Math.floor(input.usage?.inputTokens ?? 0));
  const outTokens = Math.max(0, Math.floor(input.usage?.outputTokens ?? 0));
  const total = Math.max(inTokens + outTokens, Math.floor(input.usage?.totalTokens ?? 0));
  await db.run(
    `INSERT INTO ai_usage (id, user_id, repo_id, drift_id, stage, mode, provider, model,
       input_tokens, output_tokens, total_tokens, estimated_cost_usd, status, error_code, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      newId('aiu'),
      input.userId,
      input.repoId,
      input.driftId,
      input.stage,
      input.mode,
      input.provider,
      input.model,
      inTokens,
      outTokens,
      total,
      input.costUsd ?? 0,
      input.status,
      input.errorCode ?? null,
      nowIso(),
    ],
  );
}

export function estimateCost(managed: NonNullable<WebConfig['managedAi']>, usage?: ModelUsage): number {
  const input = (usage?.inputTokens ?? 0) / 1000 * managed.costPer1kInputUsd;
  const output = (usage?.outputTokens ?? 0) / 1000 * managed.costPer1kOutputUsd;
  return Math.round((input + output) * 1e6) / 1e6;
}

export async function dailyUsage(db: Database, userId: string): Promise<AiUsageSummary & { tokens: number; runs: number; cost: number }> {
  const day = nowIso().slice(0, 10);
  const rows = await db.all(
    `SELECT stage, status, input_tokens, output_tokens, total_tokens, estimated_cost_usd, mode
     FROM ai_usage WHERE user_id = $1 AND created_at >= $2 AND stage != 'test'`,
    [userId, `${day}T00:00:00.000Z`],
  );
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cost = 0;
  let failures = 0;
  for (const row of rows) {
    inputTokens += Number(row['input_tokens']);
    outputTokens += Number(row['output_tokens']);
    totalTokens += Number(row['total_tokens']);
    cost += Number(row['estimated_cost_usd']);
    if (row['status'] !== 'ok') failures += 1;
  }
  return {
    runs: rows.length,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: Math.round(cost * 1e6) / 1e6,
    failures,
    limits: null,
    tokens: totalTokens,
    cost,
  };
}

export async function enforceManagedLimits(db: Database, config: WebConfig, userId: string): Promise<void> {
  const managed = config.managedAi;
  if (!managed) throw new Error('Inifore-managed AI is not configured on this server');
  const usage = await dailyUsage(db, userId);
  if (usage.runs >= managed.dailyRunLimit) {
    throw new Error(`daily managed AI run limit reached (${managed.dailyRunLimit}); try again tomorrow or use BYOK`);
  }
  if (usage.tokens >= managed.dailyTokenLimit) {
    throw new Error(`daily managed AI token limit reached (${managed.dailyTokenLimit}); try again tomorrow or use BYOK`);
  }
  if (managed.dailyCostLimitUsd !== null && usage.cost >= managed.dailyCostLimitUsd) {
    throw new Error(`daily managed AI cost limit reached ($${managed.dailyCostLimitUsd}); try again tomorrow or use BYOK`);
  }
}

export async function usageSummary(db: Database, config: WebConfig, userId: string): Promise<AiUsageSummary> {
  const summary = await dailyUsage(db, userId);
  const managed = config.managedAi;
  return {
    runs: summary.runs,
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    totalTokens: summary.totalTokens,
    estimatedCostUsd: summary.estimatedCostUsd,
    failures: summary.failures,
    limits: managed ? {
      dailyTokenLimit: managed.dailyTokenLimit,
      dailyRunLimit: managed.dailyRunLimit,
      dailyCostLimitUsd: managed.dailyCostLimitUsd,
    } : null,
  };
}

export interface ResolveOptions extends UsageContext {
  db: Database;
  config: WebConfig;
  /** Legacy external command adapter (development/testing); takes precedence only when no explicit workspace mode is set. */
  agentCmd?: string | null;
  fetchImpl?: typeof fetch;
}

/**
 * Server-side credential resolution. Explicit workspace mode wins over legacy
 * environment/command configuration so hosted SaaS works without local setup.
 * Returns null when the caller should fall back to its existing legacy path.
 */
export async function resolveAiForRun(opts: ResolveOptions): Promise<ResolvedAi | null> {
  const { db, config, userId, repoId, driftId, stage } = opts;
  const settings = await getWorkspaceAiSettings(db, userId);
  const managed = config.managedAi;
  const credential = await getByokCredential(db, config.secret, userId, repoId);

  let mode: AiMode | null = settings.mode;
  if (mode === null) {
    if (opts.agentCmd) return null; // preserve OpenCode dev adapter
    if (managed !== null) mode = 'managed';
    else if (credential !== null) mode = 'byok';
    else if (process.env['OPENAI_API_KEY']?.trim() && (process.env['OPENAI_MODEL'] ?? process.env['INIFORE_MODEL'] ?? process.env['DRIFTLOCK_MODEL'])) return null;
    else return null;
  }

  if (mode === 'byok') {
    if (!credential) throw new Error('BYOK AI credential is not configured for this workspace');
    const adapter = createProviderAdapter({
      provider: credential.provider,
      apiKey: credential.apiKey!,
      model: credential.model,
      baseUrl: credential.baseUrl,
      fetchImpl: opts.fetchImpl,
    });
    return {
      mode: 'byok',
      provider: credential.provider,
      model: credential.model,
      credentialId: credential.id,
      enforceLimits: false,
      adapter: withUsageRecording(db, config, adapter, {
        userId, repoId, driftId, stage, mode: 'byok',
        provider: credential.provider, model: credential.model,
      }),
    };
  }

  if (!managed) throw new Error('Inifore-managed AI is not configured on this server (set INIFORE_MANAGED_AI_API_KEY)');
  await enforceManagedLimits(db, config, userId);
  const model = settings.managedModel && settings.managedModel.length > 0 ? settings.managedModel : managed.model;
  const adapter = createProviderAdapter({
    provider: managed.provider,
    apiKey: managed.apiKey,
    model,
    baseUrl: managed.baseUrl,
    fetchImpl: opts.fetchImpl,
  });
  return {
    mode: 'managed',
    provider: managed.provider,
    model,
    credentialId: null,
    enforceLimits: true,
    adapter: withUsageRecording(db, config, adapter, {
      userId, repoId, driftId, stage, mode: 'managed',
      provider: managed.provider, model,
    }),
  };
}

function withUsageRecording(
  db: Database,
  config: WebConfig,
  adapter: ModelAdapter,
  ctx: UsageContext & { mode: 'managed' | 'byok'; provider: string; model: string },
): ModelAdapter {
  const managed = config.managedAi;
  return new UsageRecordingAdapter(adapter, async (usage) => {
    await recordAiUsage(db, {
      ...ctx,
      usage,
      costUsd: ctx.mode === 'managed' && managed ? estimateCost(managed, usage) : 0,
      status: 'ok',
    });
  });
}

/** Sliding-window limiter for credential connection tests. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly clock: () => number;
  constructor(max: number, windowMs: number, clock: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.clock = clock;
  }
  allow(key: string): boolean {
    const now = this.clock();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** Generates an Inifore API key; the raw value is returned once, only its hash is stored. */
export async function createApiKey(db: Database, input: {
  userId: string;
  name: string;
  scopes: readonly string[];
  expiresAt?: string | null;
}): Promise<{ id: string; rawKey: string; prefix: string; scopes: string[]; createdAt: string; expiresAt: string | null }> {
  const name = input.name.trim();
  if (name.length === 0 || name.length > 100) throw new Error('key name is required (max 100 characters)');
  const scopes = input.scopes.length > 0 ? [...new Set(input.scopes)].filter((s) => s === 'read' || s === 'write') : ['read'];
  if (scopes.length === 0) throw new Error('invalid scopes');
  const rawKey = `dl_live_${randomToken(32)}`;
  const id = newId('key');
  const createdAt = nowIso();
  const expiresAt = input.expiresAt ?? null;
  await db.run(
    `INSERT INTO api_keys (id, user_id, name, prefix, key_hash, scopes, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, input.userId, name, 'dl_live_', hashToken(rawKey), JSON.stringify(scopes), createdAt, expiresAt],
  );
  return { id, rawKey, prefix: 'dl_live_', scopes, createdAt, expiresAt };
}

export async function listApiKeys(db: Database, userId: string): Promise<Array<{
  id: string; name: string; prefix: string; scopes: string[]; createdAt: string;
  lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null;
}>> {
  const rows = await db.all('SELECT * FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
  return rows.filter(isRecord).map((row) => ({
    id: String(row['id']),
    name: String(row['name']),
    prefix: String(row['prefix']),
    scopes: parseScopes(row['scopes']),
    createdAt: String(row['created_at']),
    lastUsedAt: row['last_used_at'] === null ? null : String(row['last_used_at']),
    expiresAt: row['expires_at'] === null ? null : String(row['expires_at']),
    revokedAt: row['revoked_at'] === null ? null : String(row['revoked_at']),
  }));
}

function parseScopes(raw: unknown): string[] {
  if (typeof raw !== 'string') return ['read'];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : ['read'];
  } catch { return ['read']; }
}

export async function revokeApiKey(db: Database, userId: string, id: string): Promise<boolean> {
  const res = await db.run(
    'UPDATE api_keys SET revoked_at = $1 WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL',
    [nowIso(), id, userId],
  );
  return res.changes > 0;
}

export async function rotateApiKey(db: Database, userId: string, id: string, expiresAt?: string | null): Promise<{ rawKey: string; id: string } | null> {
  const row = await db.get('SELECT * FROM api_keys WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [id, userId]);
  if (!isRecord(row)) return null;
  const rawKey = `dl_live_${randomToken(32)}`;
  await db.run(
    'UPDATE api_keys SET key_hash = $1, created_at = $2, expires_at = $3, revoked_at = NULL WHERE id = $4 AND user_id = $5',
    [hashToken(rawKey), nowIso(), expiresAt ?? null, id, userId],
  );
  return { id: String(row['id']), rawKey };
}

export async function apiKeyAuth(db: Database, rawKey: string | null, requiredScope: 'read' | 'write' = 'read'): Promise<{ userId: string; keyId: string; scopes: string[] } | null> {
  if (!rawKey || !rawKey.startsWith('dl_live_')) return null;
  const row = await db.get('SELECT * FROM api_keys WHERE key_hash = $1', [hashToken(rawKey)]);
  if (!isRecord(row)) return null;
  if (row['revoked_at'] !== null) return null;
  if (row['expires_at'] !== null && String(row['expires_at']) <= nowIso()) return null;
  const scopes = parseScopes(row['scopes']);
  if (!scopes.includes(requiredScope) && !scopes.includes('write')) return null;
  await db.run('UPDATE api_keys SET last_used_at = $1 WHERE id = $2', [nowIso(), String(row['id'])]);
  return { userId: String(row['user_id']), keyId: String(row['id']), scopes };
}
