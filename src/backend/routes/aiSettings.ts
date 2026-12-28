import { managedAiReady } from '../config.ts';
import { HttpError, Router, sendJson } from '../http.ts';
import {
  createApiKey,
  deleteByokCredential,
  getCredentialById,
  getWorkspaceAiSettings,
  isAiMode,
  isAiProvider,
  listApiKeys,
  listByokCredentials,
  publicCredential,
  RateLimiter,
  recordAudit,
  recordCredentialTest,
  rotateApiKey,
  revokeApiKey,
  saveByokCredential,
  setWorkspaceAiMode,
  usageSummary,
} from '../ai/credentials.ts';
import { testProviderConnection } from '../ai/adapters.ts';
import { type AppContext } from './context.ts';
import { createApiAuth } from '../apiAuth.ts';


export interface AiSettingsData {
  mode: import('../ai/types.ts').AiMode | null;
  managedReady: boolean;
  managedModel: string | null;
  credentials: import('../ai/types.ts').AiCredentialRecord[];
  usage: import('../ai/types.ts').AiUsageSummary;
  apiKeys: ReturnType<typeof listApiKeys>;
  newKeyOnce: string | null;
}

export function createAiSettingsHelpers(app: AppContext) {
  const { db, config } = app;
  const testLimiter = new RateLimiter(10, 10 * 60 * 1000);
  const { requireApi, readApiSecured } = createApiAuth(db, config);

  function aiSettingsData(userId: string, newKeyOnce: string | null = null): AiSettingsData {
    const settings = getWorkspaceAiSettings(db, userId);
    const managedReady = managedAiReady(config);
    const credentials = listByokCredentials(db, userId);
    const mode = settings.mode ?? (managedReady ? 'managed' : credentials.length > 0 ? 'byok' : null);
    return {
      mode,
      managedReady,
      managedModel: settings.managedModel,
      credentials,
      usage: usageSummary(db, config, userId),
      apiKeys: listApiKeys(db, userId),
      newKeyOnce,
    };
  }

  function applyAiMode(userId: string, body: Record<string, string>): void {
    const mode = isAiMode(body.mode) ? body.mode : null;
    if (!mode) throw new HttpError(400, 'AI mode must be managed or byok');
    const managedModel = (body.managedModel ?? '').trim() || null;
    setWorkspaceAiMode(db, userId, mode, managedModel);
    recordAudit(db, { userId, actor: 'user', action: 'ai.mode_changed', targetType: 'workspace', metadata: { mode, managedModel } });
  }

  function applyByokCredential(userId: string, body: Record<string, string>) {
    if (!isAiProvider(body.provider)) throw new HttpError(400, 'unsupported AI provider');
    const record = saveByokCredential(db, {
      userId,
      provider: body.provider,
      model: body.model ?? '',
      apiKey: body.apiKey ?? '',
      baseUrl: body.baseUrl ?? null,
      secret: config.secret,
    });
    recordAudit(db, {
      userId, actor: 'user', action: 'ai.credential_saved', targetType: 'ai_credential', targetId: record.id,
      metadata: { provider: record.provider, model: record.model },
    });
    return publicCredential(record);
  }

  async function runCredentialTest(userId: string, id: string) {
    if (!testLimiter.allow(userId)) throw new HttpError(429, 'too many connection tests; try again in 10 minutes');
    const record = getCredentialById(db, config.secret, userId, id);
    if (!record || !record.apiKey) throw new HttpError(404, 'credential not found');
    const result = await testProviderConnection({
      provider: record.provider,
      apiKey: record.apiKey,
      baseUrl: record.baseUrl,
    });
    recordCredentialTest(db, userId, id, result.ok);
    recordAudit(db, {
      userId, actor: 'user', action: 'ai.credential_tested', targetType: 'ai_credential', targetId: id,
      metadata: { provider: record.provider, ok: result.ok, status: result.status },
    });
    return result;
  }

  function applyDeleteCredential(userId: string, id: string): boolean {
    const deleted = deleteByokCredential(db, userId, id);
    if (deleted) recordAudit(db, { userId, actor: 'user', action: 'ai.credential_deleted', targetType: 'ai_credential', targetId: id });
    return deleted;
  }

  function applyCreateKey(userId: string, body: Record<string, string>) {
    const scope = body.scope === 'write' ? 'write' : 'read';
    const created = createApiKey(db, { userId, name: body.name ?? '', scopes: [scope] });
    recordAudit(db, { userId, actor: 'user', action: 'api_key.created', targetType: 'api_key', targetId: created.id, metadata: { scopes: created.scopes } });
    return created;
  }

  function applyRevokeKey(userId: string, id: string): boolean {
    const ok = revokeApiKey(db, userId, id);
    if (ok) recordAudit(db, { userId, actor: 'user', action: 'api_key.revoked', targetType: 'api_key', targetId: id });
    return ok;
  }

  function applyRotateKey(userId: string, id: string) {
    const rotated = rotateApiKey(db, userId, id);
    if (rotated) recordAudit(db, { userId, actor: 'user', action: 'api_key.rotated', targetType: 'api_key', targetId: id });
    return rotated;
  }

  return {
    aiSettingsData, applyAiMode, applyByokCredential, runCredentialTest,
    applyDeleteCredential, applyCreateKey, applyRevokeKey, applyRotateKey,
    requireApi, readApiSecured,
  };
}

export type AiSettingsHelpers = ReturnType<typeof createAiSettingsHelpers>;

export function registerAiSettingsRoutes(router: Router, app: AppContext, helpers: AiSettingsHelpers): void {
  const { db, config } = app;
  const {
    aiSettingsData, applyAiMode, applyByokCredential, runCredentialTest, applyDeleteCredential,
    applyCreateKey, applyRevokeKey, applyRotateKey, requireApi, readApiSecured,
  } = helpers;

  router.get('/api/ai/settings', async (req, res) => {
    const auth = await requireApi(req);
    const data = aiSettingsData(auth.userId);
    sendJson(res, 200, {
      mode: data.mode,
      managedReady: data.managedReady,
      managedModel: data.managedModel,
      credentials: data.credentials,
      usage: data.usage,
      apiKeys: data.apiKeys,
      agentConfigured: config.agentCmd !== null,
    });
  });

  router.post('/api/ai/settings', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    applyAiMode(auth.userId, body);
    const data = aiSettingsData(auth.userId);
    sendJson(res, 200, { ok: true, mode: data.mode, managedModel: data.managedModel });
  });

  router.post('/api/ai/credentials', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const record = applyByokCredential(auth.userId, body);
    sendJson(res, 201, { ok: true, credential: record });
  });

  router.post('/api/ai/credentials/:id/test', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const result = await runCredentialTest(auth.userId, ctx.params.id);
    sendJson(res, result.ok ? 200 : 502, result);
  });

  router.post('/api/ai/credentials/:id/delete', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    if (!applyDeleteCredential(auth.userId, ctx.params.id)) throw new HttpError(404, 'credential not found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/ai/usage', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, usageSummary(db, config, auth.userId));
  });

  router.get('/api/ai/keys', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, { keys: listApiKeys(db, auth.userId) });
  });

  router.post('/api/ai/keys', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const created = applyCreateKey(auth.userId, body);
    sendJson(res, 201, { ok: true, key: created });
  });

  router.post('/api/ai/keys/:id/revoke', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    if (!applyRevokeKey(auth.userId, ctx.params.id)) throw new HttpError(404, 'API key not found');
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/ai/keys/:id/rotate', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const rotated = applyRotateKey(auth.userId, ctx.params.id);
    if (!rotated) throw new HttpError(404, 'API key not found');
    sendJson(res, 200, { ok: true, key: rotated });
  });

  router.get('/api/ai/audit', async (req, res) => {
    const auth = await requireApi(req);
    const rows = db.prepare('SELECT id, action, target_type, target_id, metadata, created_at FROM audit_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(auth.userId);
    sendJson(res, 200, { events: rows });
  });
}
