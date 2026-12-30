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
  listAuditEvents,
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
  apiKeys: Awaited<ReturnType<typeof listApiKeys>>;
  newKeyOnce: string | null;
}

export function createAiSettingsHelpers(app: AppContext) {
  const { db, config } = app;
  const testLimiter = new RateLimiter(10, 10 * 60 * 1000);
  const { requireApi, readApiSecured } = createApiAuth(db, config);

  async function aiSettingsData(userId: string, newKeyOnce: string | null = null): Promise<AiSettingsData> {
    const settings = await getWorkspaceAiSettings(db, userId);
    const managedReady = managedAiReady(config);
    const credentials = await listByokCredentials(db, userId);
    const mode = settings.mode ?? (managedReady ? 'managed' : credentials.length > 0 ? 'byok' : null);
    return {
      mode,
      managedReady,
      managedModel: settings.managedModel,
      credentials,
      usage: await usageSummary(db, config, userId),
      apiKeys: await listApiKeys(db, userId),
      newKeyOnce,
    };
  }

  async function applyAiMode(userId: string, body: Record<string, string>): Promise<void> {
    const mode = isAiMode(body.mode) ? body.mode : null;
    if (!mode) throw new HttpError(400, 'AI mode must be managed or byok');
    const managedModel = (body.managedModel ?? '').trim() || null;
    await db.transaction(async (tx) => {
      await setWorkspaceAiMode(tx, userId, mode, managedModel);
      await recordAudit(tx, { userId, actor: 'user', action: 'ai.mode_changed', targetType: 'workspace', metadata: { mode, managedModel } });
    });
  }

  async function applyByokCredential(userId: string, body: Record<string, string>) {
    if (!isAiProvider(body.provider)) throw new HttpError(400, 'unsupported AI provider');
    return db.transaction(async (tx) => {
      const record = await saveByokCredential(tx, {
        userId,
        provider: body.provider,
        model: body.model ?? '',
        apiKey: body.apiKey ?? '',
        baseUrl: body.baseUrl ?? null,
        secret: config.secret,
      });
      await recordAudit(tx, {
        userId, actor: 'user', action: 'ai.credential_saved', targetType: 'ai_credential', targetId: record.id,
        metadata: { provider: record.provider, model: record.model },
      });
      return publicCredential(record);
    });
  }

  async function runCredentialTest(userId: string, id: string) {
    if (!testLimiter.allow(userId)) throw new HttpError(429, 'too many connection tests; try again in 10 minutes');
    const record = await getCredentialById(db, config.secret, userId, id);
    if (!record || !record.apiKey) throw new HttpError(404, 'credential not found');
    const result = await testProviderConnection({
      provider: record.provider,
      apiKey: record.apiKey,
      baseUrl: record.baseUrl,
    });
    await db.transaction(async (tx) => {
      await recordCredentialTest(tx, userId, id, result.ok);
      await recordAudit(tx, {
        userId, actor: 'user', action: 'ai.credential_tested', targetType: 'ai_credential', targetId: id,
        metadata: { provider: record.provider, ok: result.ok, status: result.status },
      });
    });
    return result;
  }

  async function applyDeleteCredential(userId: string, id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const deleted = await deleteByokCredential(tx, userId, id);
      if (deleted) await recordAudit(tx, { userId, actor: 'user', action: 'ai.credential_deleted', targetType: 'ai_credential', targetId: id });
      return deleted;
    });
  }

  async function applyCreateKey(userId: string, body: Record<string, string>) {
    const scope = body.scope === 'write' ? 'write' : 'read';
    return db.transaction(async (tx) => {
      const created = await createApiKey(tx, { userId, name: body.name ?? '', scopes: [scope] });
      await recordAudit(tx, { userId, actor: 'user', action: 'api_key.created', targetType: 'api_key', targetId: created.id, metadata: { scopes: created.scopes } });
      return created;
    });
  }

  async function applyRevokeKey(userId: string, id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const ok = await revokeApiKey(tx, userId, id);
      if (ok) await recordAudit(tx, { userId, actor: 'user', action: 'api_key.revoked', targetType: 'api_key', targetId: id });
      return ok;
    });
  }

  async function applyRotateKey(userId: string, id: string) {
    return db.transaction(async (tx) => {
      const rotated = await rotateApiKey(tx, userId, id);
      if (rotated) await recordAudit(tx, { userId, actor: 'user', action: 'api_key.rotated', targetType: 'api_key', targetId: id });
      return rotated;
    });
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
    const data = await aiSettingsData(auth.userId);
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
    await applyAiMode(auth.userId, body);
    const data = await aiSettingsData(auth.userId);
    sendJson(res, 200, { ok: true, mode: data.mode, managedModel: data.managedModel });
  });

  router.post('/api/ai/credentials', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const record = await applyByokCredential(auth.userId, body);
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
    if (!(await applyDeleteCredential(auth.userId, ctx.params.id))) throw new HttpError(404, 'credential not found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/ai/usage', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, await usageSummary(db, config, auth.userId));
  });

  router.get('/api/ai/keys', async (req, res) => {
    const auth = await requireApi(req);
    sendJson(res, 200, { keys: await listApiKeys(db, auth.userId) });
  });

  router.post('/api/ai/keys', async (req, res) => {
    const auth = await requireApi(req, 'write');
    const body = await readApiSecured(req, auth);
    const created = await applyCreateKey(auth.userId, body);
    sendJson(res, 201, { ok: true, key: created });
  });

  router.post('/api/ai/keys/:id/revoke', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    if (!(await applyRevokeKey(auth.userId, ctx.params.id))) throw new HttpError(404, 'API key not found');
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/ai/keys/:id/rotate', async (req, res, ctx) => {
    const auth = await requireApi(req, 'write');
    await readApiSecured(req, auth);
    const rotated = await applyRotateKey(auth.userId, ctx.params.id);
    if (!rotated) throw new HttpError(404, 'API key not found');
    sendJson(res, 200, { ok: true, key: rotated });
  });

  router.get('/api/ai/audit', async (req, res) => {
    const auth = await requireApi(req);
    const events = await listAuditEvents(db, auth.userId);
    sendJson(res, 200, { events });
  });
}
