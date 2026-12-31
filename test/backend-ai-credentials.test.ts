import test from 'node:test';
import assert from 'node:assert/strict';
import type { Database } from '../be/src/backend/db.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import type { WebConfig } from '../be/src/backend/config.ts';
import { decryptSecret } from '../be/src/backend/crypto.ts';
import {
  apiKeyAuth,
  createApiKey,
  deleteByokCredential,
  enforceManagedLimits,
  estimateCost,
  getByokCredential,
  getCredentialById,
  getWorkspaceAiSettings,
  listApiKeys,
  listByokCredentials,
  recordAiUsage,
  recordAudit,
  resolveAiForRun,
  revokeApiKey,
  rotateApiKey,
  saveByokCredential,
  setWorkspaceAiMode,
  usageSummary,
} from '../be/src/backend/ai/credentials.ts';
import { RateLimiter } from '../be/src/backend/ai/credentials.ts';
import { testProviderConnection, UsageRecordingAdapter } from '../be/src/backend/ai/adapters.ts';
import type { ModelAdapter, ModelRequest, ModelResponse } from '../src/agent/model/types.ts';
import { openTestDatabase } from './helpers/postgres.ts';

function makeConfig(overrides: Record<string, string | undefined> = {}): WebConfig {
  return loadConfig({
    DRIFTLOCK_SECRET: 'test-secret-long-enough-for-encryption',
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
    DRIFTLOCK_AGENT_CMD: undefined,
    OPENAI_API_KEY: undefined,
    OPENAI_MODEL: undefined,
    DRIFTLOCK_MODEL: undefined,
    ...overrides,
  });
}

async function withDb(fn: (db: Database, config: WebConfig) => Promise<void>): Promise<void> {
  const db = await openTestDatabase();
  try {
    await fn(db, makeConfig());
  } finally {
    await db.close();
  }
}

async function seedUser(db: Database, id: string): Promise<void> {
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', [id, id, new Date().toISOString()]);
}

test('INIFORE_ env names are read, with DRIFTLOCK_ kept as legacy fallback', () => {
  const current = loadConfig({
    INIFORE_SECRET: 'inifore-secret-value',
    INIFORE_PUBLIC_URL: 'http://localhost:3000',
    INIFORE_AGENT_CMD: 'opencode run',
    INIFORE_MANAGED_AI_API_KEY: 'sk-inifore-managed',
    INIFORE_MANAGED_AI_DAILY_RUN_LIMIT: '7',
  });
  assert.equal(current.secret, 'inifore-secret-value');
  assert.equal(current.publicUrl, 'http://localhost:3000');
  assert.equal(current.agentCmd, 'opencode run');
  assert.equal(current.managedAi?.dailyRunLimit, 7);
  const legacy = loadConfig({ DRIFTLOCK_SECRET: 'legacy-secret-value', DRIFTLOCK_AGENT_CMD: 'claude -p' });
  assert.equal(legacy.secret, 'legacy-secret-value');
  assert.equal(legacy.agentCmd, 'claude -p');
  const both = loadConfig({ INIFORE_SECRET: 'new-wins', DRIFTLOCK_SECRET: 'old-loses' });
  assert.equal(both.secret, 'new-wins');
});

test('BYOK credential is encrypted at rest and never stored as plaintext', async () => {
  await withDb(async (db, config) => {
    await seedUser(db, 'u1');
    const key = 'sk-test-abcdefghijklmnopqrstuvwxyz';
    const rec = await saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: key, secret: config.secret,
    });
    const row = await db.get('SELECT api_key FROM ai_credentials WHERE id = $1', [rec.id]) as { api_key: string };
    assert.doesNotMatch(row.api_key, /sk-test-/);
    assert.equal(row.api_key.startsWith('v1.'), true);
    assert.equal(decryptSecret(config.secret, row.api_key), key);
    assert.equal('apiKey' in (await listByokCredentials(db, 'u1'))[0], false);
  });
});

test('BYOK credential retrieval, update, and deletion are scoped to the workspace', async () => {
  await withDb(async (db, config) => {
    await seedUser(db, 'u1');
    await seedUser(db, 'u2');
    const first = await saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test-firstkey123456', secret: config.secret,
    });
    assert.equal(await getCredentialById(db, config.secret, 'u2', first.id), null);
    assert.equal(await deleteByokCredential(db, 'u2', first.id), false);
    assert.equal((await getByokCredential(db, config.secret, 'u2'))?.apiKey, undefined);

    const updated = await saveByokCredential(db, {
      userId: 'u1', provider: 'anthropic', model: 'claude-3-5-haiku-latest', apiKey: 'sk-ant-updatedkey1234', secret: config.secret,
    });
    assert.equal(updated.id, first.id);
    assert.equal(updated.provider, 'anthropic');
    assert.equal((await getByokCredential(db, config.secret, 'u1'))?.apiKey, 'sk-ant-updatedkey1234');
    assert.equal(await deleteByokCredential(db, 'u1', first.id), true);
    assert.equal(await getByokCredential(db, config.secret, 'u1'), null);
  });
});

test('invalid BYOK inputs are rejected', async () => {
  await withDb(async (db, config) => {
    await seedUser(db, 'u1');
    await assert.rejects(saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'short', secret: config.secret,
    }), /API key/);
    await assert.rejects(saveByokCredential(db, {
      userId: 'u1', provider: 'unknown' as 'openai', model: 'm', apiKey: 'sk-test-validkey123456', secret: config.secret,
    }), /unsupported|provider/);
    await assert.rejects(saveByokCredential(db, {
      userId: 'u1', provider: 'openai_compatible', model: 'm', apiKey: 'sk-test-validkey123456',
      baseUrl: 'http://evil.example.com/v1', secret: config.secret,
    }), /https/);
  });
});

test('managed AI configuration and missing provider credential are handed honestly', async () => {
  await withDb(async (db) => {
    await seedUser(db, 'u1');
    const noManaged = makeConfig({ DRIFTLOCK_MANAGED_AI_API_KEY: undefined });
    assert.equal(noManaged.managedAi, null);
    await setWorkspaceAiMode(db, 'u1', 'managed');
    await assert.rejects(resolveAiForRun({ db, config: noManaged, userId: 'u1', repoId: null, driftId: 'd', stage: 'investigate' }), /not configured/);

    const withManaged = makeConfig({
      DRIFTLOCK_MANAGED_AI_API_KEY: 'sk-managed-secret-key',
      DRIFTLOCK_MANAGED_AI_MODEL: 'gpt-4o-mini',
      DRIFTLOCK_MANAGED_AI_DAILY_RUN_LIMIT: '2',
      DRIFTLOCK_MANAGED_AI_COST_PER_1K_INPUT_USD: '0.001',
      DRIFTLOCK_MANAGED_AI_COST_PER_1K_OUTPUT_USD: '0.002',
    });
    const resolved = await resolveAiForRun({ db, config: withManaged, userId: 'u1', repoId: null, driftId: 'd1', stage: 'investigate' });
    assert.equal(resolved?.mode, 'managed');
    assert.equal(resolved?.enforceLimits, true);
    // Managed key must never appear in the resolved model string or metadata.
    assert.doesNotMatch(JSON.stringify({ model: resolved?.model, id: resolved?.adapter.id }), /sk-managed-secret-key/);
    assert.equal(estimateCost(withManaged.managedAi!, { inputTokens: 1000, outputTokens: 2000 }), 0.005);
  });
});

test('usage tracking enforces managed limits and preserves BYOK unmetered', async () => {
  await withDb(async (db) => {
    await seedUser(db, 'u1');
    const config = makeConfig({
      DRIFTLOCK_MANAGED_AI_API_KEY: 'sk-managed-secret-key',
      DRIFTLOCK_MANAGED_AI_DAILY_TOKEN_LIMIT: '100',
      DRIFTLOCK_MANAGED_AI_DAILY_RUN_LIMIT: '3',
      DRIFTLOCK_MANAGED_AI_DAILY_COST_USD: '0.01',
      DRIFTLOCK_MANAGED_AI_COST_PER_1K_INPUT_USD: '0.01',
      DRIFTLOCK_MANAGED_AI_COST_PER_1K_OUTPUT_USD: '0.02',
    });
    await setWorkspaceAiMode(db, 'u1', 'managed');
    await recordAiUsage(db, {
      userId: 'u1', repoId: null, driftId: 'd', stage: 'investigate', mode: 'managed',
      provider: 'openai', model: 'gpt-4o-mini', usage: { inputTokens: 60, outputTokens: 60 },
      costUsd: 0.0018, status: 'ok',
    });
    const summary = await usageSummary(db, config, 'u1');
    assert.equal(summary.runs, 1);
    assert.equal(summary.totalTokens, 120);
    assert.equal(summary.limits?.dailyTokenLimit, 100);
    assert.equal(summary.limits?.dailyRunLimit, 3);
    await assert.rejects(enforceManagedLimits(db, config, 'u1'), /token limit/);

    await setWorkspaceAiMode(db, 'u1', 'byok');
    await saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test-byokkey12345', secret: config.secret,
    });
    const byok = await resolveAiForRun({ db, config, userId: 'u1', repoId: null, driftId: 'd', stage: 'remediate' });
    assert.equal(byok?.mode, 'byok');
    assert.equal(byok?.enforceLimits, false);
  });
});

test('credential resolution preserves legacy OpenCode adapter and env model compatibility', async () => {
  await withDb(async (db) => {
    await seedUser(db, 'u1');
    assert.equal(await resolveAiForRun({
      db, config: makeConfig(), userId: 'u1', repoId: null, driftId: 'd', stage: 'investigate', agentCmd: 'opencode run',
    }), null);
    const envConfig = makeConfig({ OPENAI_API_KEY: 'sk-env-key', OPENAI_MODEL: 'gpt-4o-mini' });
    assert.equal(await resolveAiForRun({
      db, config: envConfig, userId: 'u1', repoId: null, driftId: 'd', stage: 'investigate',
    }), null);
    // Explicit dashboard mode overrides server-wide dev agent command.
    await saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test-byokkey12345', secret: envConfig.secret,
    });
    await setWorkspaceAiMode(db, 'u1', 'byok');
    const hosted = await resolveAiForRun({
      db, config: envConfig, userId: 'u1', repoId: null, driftId: 'd', stage: 'investigate', agentCmd: 'opencode run',
    });
    assert.equal(hosted?.mode, 'byok');
  });
});

test('DriftLock API keys are hashed, scoped, revocable, and rotatable', async () => {
  await withDb(async (db) => {
    await seedUser(db, 'u1');
    await seedUser(db, 'u2');
    const created = await createApiKey(db, { userId: 'u1', name: 'CI', scopes: ['read'] });
    assert.match(created.rawKey, /^dl_live_/);
    const row = await db.get('SELECT key_hash FROM api_keys WHERE id = $1', [created.id]) as { key_hash: string };
    assert.doesNotMatch(row.key_hash, /dl_live_/);
    assert.equal((await apiKeyAuth(db, created.rawKey))?.userId, 'u1');
    assert.equal(await apiKeyAuth(db, created.rawKey, 'write'), null);
    assert.equal(await revokeApiKey(db, 'u2', created.id), false);
    const rotated = await rotateApiKey(db, 'u1', created.id);
    assert.ok(rotated);
    assert.notEqual(rotated.rawKey, created.rawKey);
    assert.equal(await apiKeyAuth(db, created.rawKey), null);
    assert.equal((await apiKeyAuth(db, rotated.rawKey))?.userId, 'u1');
    assert.equal(await revokeApiKey(db, 'u1', created.id), true);
    assert.equal(await apiKeyAuth(db, rotated.rawKey), null);
    assert.equal((await listApiKeys(db, 'u1')).length, 1);
  });
});

test('connection test and rate limiter never leak the key', async () => {
  await withDb(async (db, config) => {
    await seedUser(db, 'u1');
    const key = 'sk-test-supersecret-key-1234';
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), headers: init?.headers as Record<string, string> });
      if (String(input).includes('bad')) return new Response('invalid api key: sk-test-supersecret-key-1234', { status: 401 });
      return new Response('[]', { status: 200 });
    };
    const ok = await testProviderConnection({ provider: 'openai', apiKey: key, fetchImpl });
    assert.equal(ok.ok, true);
    const bad = await testProviderConnection({ provider: 'openai', apiKey: key, baseUrl: 'http://127.0.0.1:9/bad', fetchImpl });
    assert.equal(bad.ok, false);
    assert.doesNotMatch(bad.message, /supersecret/);
    assert.equal(calls[0]?.headers['Authorization'], `Bearer ${key}`);
    const limiter = new RateLimiter(2, 1000, () => 1000);
    assert.equal(limiter.allow('u1'), true);
    assert.equal(limiter.allow('u1'), true);
    assert.equal(limiter.allow('u1'), false);
    assert.equal(limiter.allow('u2'), true);
    await recordAudit(db, { userId: 'u1', actor: 'user', action: 'ai.credential_saved', targetType: 'ai_credential', metadata: { apiKey: key } });
    const audit = await db.get('SELECT metadata FROM audit_events WHERE user_id = $1', ['u1']) as { metadata: string };
    assert.doesNotMatch(audit.metadata, /supersecret/);
    void config;
  });
});

test('usage recording wrapper reports provider token counts without modifying the response', async () => {
  const adapter: ModelAdapter = {
    id: 'mock',
    complete: async (_req: ModelRequest): Promise<ModelResponse> => ({
      content: 'ok', toolCalls: [], finishReason: 'stop', usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
    }),
  };
  let seen: number | undefined;
  const wrapped = new UsageRecordingAdapter(adapter, (u) => { seen = u?.totalTokens; });
  const res = await wrapped.complete({ model: 'm', system: 's', messages: [], tools: [] });
  assert.equal(res.content, 'ok');
  assert.equal(seen, 20);
});
