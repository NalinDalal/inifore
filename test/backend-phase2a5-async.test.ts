import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig, type WebConfig } from '../be/src/backend/config.ts';
import {
  type Database,
  installationRowByGithubId,
  insertWebhookDelivery,
  listActiveInstallations,
  listMonitoredReposByFullNameForUser,
  nowIso,
  removeRepoByFullNameForUser,
  removeReposForInstallationGithubId,
  revokeInstallationByGithubId,
  revokeInstallationForUserGithubId,
  setUserAgentCmd,
  updatePullRequestStateByNumberForRepoFullName,
  upsertInstallationRow,
  upsertRepoForUser,
  userSettings,
} from '../be/src/backend/db.ts';
import {
  apiKeyAuth,
  createApiKey,
  deleteByokCredential,
  getByokCredential,
  getCredentialById,
  getWorkspaceAiSettings,
  listApiKeys,
  listAuditEvents,
  listByokCredentials,
  recordAudit,
  revokeApiKey,
  rotateApiKey,
  saveByokCredential,
  setWorkspaceAiMode,
} from '../be/src/backend/ai/credentials.ts';
import { UsageRecordingAdapter } from '../be/src/backend/ai/adapters.ts';
import { agentConfiguredFor } from '../be/src/backend/routes/context.ts';
import type { ModelAdapter, ModelRequest, ModelResponse } from '../src/agent/model/types.ts';
import { instrumentDatabase, openTestDatabase } from './helpers/postgres.ts';

const SERVER_SECRET = 'phase2a5-test-secret-value';
const WEBHOOK_SECRET = 'phase2a5-webhook-secret';

function makeConfig(overrides: Record<string, string | undefined> = {}): WebConfig {
  return loadConfig({
    PORT: '0',
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: SERVER_SECRET,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '0',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '0',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
    OPENAI_API_KEY: undefined,
    ...overrides,
  });
}

interface ServerCtx {
  base: string;
  db: Database;
  config: WebConfig;
  stop: () => Promise<void>;
}

async function startServer(extraEnv: Record<string, string | undefined> = {}): Promise<ServerCtx> {
  const config = makeConfig(extraEnv);
  const db = await openTestDatabase();
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return {
    base: `http://127.0.0.1:${addr.port}`,
    db,
    config,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    },
  };
}

async function seedUser(db: Database, id: string): Promise<void> {
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', [id, id, nowIso()]);
}

async function seedPullRequest(db: Database, input: {
  id: string;
  userId: string;
  repoId: string;
  number: number;
  state: string;
}): Promise<void> {
  const now = nowIso();
  const driftId = `drift_${input.id}`;
  const investigationId = `inv_${input.id}`;
  const remediationId = `rem_${input.id}`;
  await db.run(`
    INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES ($1, $2, $3, 'Stripe', $4, 'src', 'spec', 'summary', 'breaking', $5, '{}', '[]', $6)
  `, [driftId, input.repoId, input.userId, `key_${input.id}`, now, now]);
  await db.run(`
    INSERT INTO investigations (id, drift_id, repo_id, user_id, status, created_at)
    VALUES ($1, $2, $3, $4, 'succeeded', $5)
  `, [investigationId, driftId, input.repoId, input.userId, now]);
  await db.run(`
    INSERT INTO remediations (id, drift_id, investigation_id, repo_id, user_id, status, created_at)
    VALUES ($1, $2, $3, $4, $5, 'proven', $6)
  `, [remediationId, driftId, investigationId, input.repoId, input.userId, now]);
  await db.run(`
    INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, number, state, created_at, updated_at)
    VALUES ($1, $2, $3, $4, 'created', $5, $6, $7, $8)
  `, [input.id, remediationId, input.repoId, input.userId, input.number, input.state, now, now]);
}

async function withInstrument<T>(
  db: Database,
  options: { onSql?: (sql: string) => void; failWhen?: (sql: string) => boolean },
  fn: () => Promise<T>,
): Promise<T> {
  const restore = instrumentDatabase(db, options);
  try {
    return await fn();
  } finally {
    restore();
  }
}

function webhookSignature(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

async function sendWebhook(base: string, secret: string, input: {
  delivery?: string;
  event?: string;
  body: string;
  signature?: string;
}): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-hub-signature-256': input.signature ?? webhookSignature(secret, input.body),
  };
  if (input.delivery !== undefined) headers['x-github-delivery'] = input.delivery;
  if (input.event !== undefined) headers['x-github-event'] = input.event;
  return fetch(`${base}/webhooks/github`, { method: 'POST', headers, body: input.body });
}

test('AI credential and API-key routes await mutation then audit, and propagate audit failures', async () => {
  const h = await startServer();
  try {
    await seedUser(h.db, 'u1');
    await seedUser(h.db, 'u2');
    const writeKey = (await createApiKey(h.db, { userId: 'u1', name: 'writer', scopes: ['write'] })).rawKey;
    const auth = { authorization: `Bearer ${writeKey}` };
    const secretKey = 'sk-test-phase2a5-never-leak-1234';

    const credentialSqls: string[] = [];
    const created = await withInstrument(h.db, { onSql: (sql) => credentialSqls.push(sql) }, () =>
      fetch(`${h.base}/api/ai/credentials`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey }),
      }));
    assert.equal(created.status, 201);
    const createdText = await created.text();
    assert.equal(createdText.includes(secretKey), false, 'credential response must never echo the key');
    const credentialInsert = credentialSqls.findIndex((sql) => sql.includes('INSERT INTO ai_credentials'));
    const credentialAudit = credentialSqls.findIndex((sql) => sql.includes('INSERT INTO audit_events'));
    assert.ok(credentialInsert >= 0, 'credential mutation must execute');
    assert.ok(credentialAudit > credentialInsert, 'audit write is awaited after credential mutation');

    const keySqls: string[] = [];
    const keyRes = await withInstrument(h.db, { onSql: (sql) => keySqls.push(sql) }, () =>
      fetch(`${h.base}/api/ai/keys`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'CI', scope: 'write' }),
      }));
    assert.equal(keyRes.status, 201);
    const keyCreated = await keyRes.json() as { key: { id: string; rawKey: string } };
    const keyInsert = keySqls.findIndex((sql) => sql.includes('INSERT INTO api_keys'));
    const keyAudit = keySqls.findIndex((sql) => sql.includes('INSERT INTO audit_events'));
    assert.ok(keyInsert >= 0, 'API key mutation must execute');
    assert.ok(keyAudit > keyInsert, 'audit write is awaited after API key mutation');

    const listText = await (await fetch(`${h.base}/api/ai/keys`, { headers: auth })).text();
    assert.equal(listText.includes(keyCreated.key.rawKey), false);
    assert.equal(listText.includes('key_hash'), false);

    const auditText = await (await fetch(`${h.base}/api/ai/audit`, { headers: auth })).text();
    assert.equal(auditText.includes(secretKey), false);
    assert.equal(auditText.includes(keyCreated.key.rawKey), false);
    const u1Audit = await listAuditEvents(h.db, 'u1');
    assert.ok(u1Audit.some((event) => event['action'] === 'ai.credential_saved'));
    assert.ok(u1Audit.some((event) => event['action'] === 'api_key.created'));
    assert.deepEqual(await listAuditEvents(h.db, 'u2'), []);

    const beforeKeys = (await listApiKeys(h.db, 'u1')).length;
    const auditFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('INSERT INTO audit_events'),
    }, () => fetch(`${h.base}/api/ai/keys`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'audit-failure', scope: 'read' }),
    }));
    assert.equal(auditFailure.status, 500);
    const failureText = await auditFailure.text();
    assert.match(failureText, /The request failed/);
    assert.equal(failureText.includes('injected'), false);
    assert.equal((await listApiKeys(h.db, 'u1')).length, beforeKeys, 'mutation and mandatory audit roll back together');
  } finally {
    await h.stop();
  }
});

test('credential confidentiality, ownership, and audit redaction hold through async helpers', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1');
    await seedUser(db, 'u2');
    const config = makeConfig();
    const secretKey = 'sk-test-confidential-key-9876';
    const saved = await saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini', apiKey: secretKey, secret: config.secret,
    });
    const row = await db.get('SELECT api_key FROM ai_credentials WHERE id = $1', [saved.id]) as { api_key: string };
    assert.equal(row.api_key.includes(secretKey), false, 'stored ciphertext must not contain plaintext');
    assert.equal(row.api_key.startsWith('v1.'), true);

    const listed = JSON.stringify(await listByokCredentials(db, 'u1'));
    assert.equal(listed.includes(secretKey), false, 'listed credentials never include the decrypted key');
    assert.equal(await getCredentialById(db, 'wrong-secret-value', 'u1', saved.id), null);
    assert.equal(await getCredentialById(db, config.secret, 'u2', saved.id), null);
    assert.equal(await deleteByokCredential(db, 'u2', saved.id), false);
    assert.equal(await getByokCredential(db, config.secret, 'u2'), null);

    await recordAudit(db, {
      userId: 'u1', actor: 'user', action: 'ai.credential_saved', targetType: 'ai_credential', targetId: saved.id,
      metadata: { apiKey: secretKey, nested: { token: secretKey, provider: 'openai' } },
    });
    const eventsText = JSON.stringify(await listAuditEvents(db, 'u1'));
    assert.equal(eventsText.includes(secretKey), false, 'audit metadata is redacted before storage');
    assert.match(eventsText, /provider/);
    assert.deepEqual(await listAuditEvents(db, 'u2'), []);

    await assert.rejects(withInstrument(db, {
      failWhen: (sql) => sql.includes('INSERT INTO audit_events'),
    }, () => recordAudit(db, {
      userId: 'u1', actor: 'user', action: 'ai.credential_deleted', targetType: 'ai_credential',
    })), /injected persistence failure/);

    assert.equal(await deleteByokCredential(db, 'u1', saved.id), true);
    assert.equal(await getCredentialById(db, config.secret, 'u1', saved.id), null);
  } finally {
    await db.close();
  }
});

test('API key expiration and workspace ownership are enforced asynchronously', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1');
    await seedUser(db, 'u2');
    const expired = await createApiKey(db, {
      userId: 'u1', name: 'expired', scopes: ['read'], expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    assert.equal(await apiKeyAuth(db, expired.rawKey), null);

    const active = await createApiKey(db, {
      userId: 'u1', name: 'active', scopes: ['read'], expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(await apiKeyAuth(db, active.rawKey, 'write'), null);
    const auth = await apiKeyAuth(db, active.rawKey);
    assert.equal(auth?.userId, 'u1');
    const usedRow = await db.get('SELECT last_used_at FROM api_keys WHERE id = $1', [active.id]) as { last_used_at: string | null };
    assert.ok(usedRow.last_used_at, 'successful auth records last_used_at');

    assert.equal(await revokeApiKey(db, 'u2', active.id), false);
    assert.equal(await rotateApiKey(db, 'u2', active.id), null);
    assert.equal((await listApiKeys(db, 'u2')).length, 0);

    const rotated = await rotateApiKey(db, 'u1', active.id);
    assert.ok(rotated);
    assert.equal(await apiKeyAuth(db, active.rawKey), null, 'rotation invalidates the previous raw key');
    assert.equal((await apiKeyAuth(db, rotated.rawKey))?.userId, 'u1');
    assert.equal(await revokeApiKey(db, 'u1', active.id), true);
    assert.equal(await revokeApiKey(db, 'u1', active.id), false);
    assert.equal(await apiKeyAuth(db, rotated.rawKey), null);

    const later = await createApiKey(db, { userId: 'u1', name: 'later', scopes: ['write'] });
    assert.ok(await apiKeyAuth(db, later.rawKey));
    await db.run('UPDATE api_keys SET expires_at = $1 WHERE id = $2', [new Date(Date.now() - 5000).toISOString(), later.id]);
    assert.equal(await apiKeyAuth(db, later.rawKey), null, 'expiration is re-read on every request');

    assert.deepEqual(await getWorkspaceAiSettings(db, 'u2'), { mode: null, managedModel: null });
    await setWorkspaceAiMode(db, 'u1', 'byok', 'gpt-test');
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u1'), { mode: 'byok', managedModel: 'gpt-test' });
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u2'), { mode: null, managedModel: null });
  } finally {
    await db.close();
  }
});

test('usage recording adapter awaits async usage writes and surfaces write failures', async () => {
  const inner: ModelAdapter = {
    id: 'mock',
    complete: async (_req: ModelRequest): Promise<ModelResponse> => ({
      content: 'ok', toolCalls: [], finishReason: 'stop', usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    }),
  };
  let recorded: number | undefined;
  const wrapper = new UsageRecordingAdapter(inner, async (usage) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    recorded = usage?.totalTokens;
  });
  const res = await wrapper.complete({ model: 'm', system: 's', messages: [], tools: [] });
  assert.equal(res.content, 'ok');
  assert.equal(recorded, 7, 'complete resolves only after the async usage write finishes');

  const failing = new UsageRecordingAdapter(inner, async () => { throw new Error('usage persistence failed'); });
  await assert.rejects(
    failing.complete({ model: 'm', system: 's', messages: [], tools: [] }),
    /usage persistence failed/,
  );
});

test('shared persistence helpers are async, scoped, and propagate failures', async () => {
  const db = await openTestDatabase();
  await seedUser(db, 'u1');
  await seedUser(db, 'u2');
  try {
    assert.deepEqual(await userSettings(db, 'u1'), { agent_cmd: null });
    await setUserAgentCmd(db, 'u1', 'opencode run');
    assert.deepEqual(await userSettings(db, 'u1'), { agent_cmd: 'opencode run' });
    assert.deepEqual(await userSettings(db, 'u2'), { agent_cmd: null });
    await setUserAgentCmd(db, 'u1', null);
    assert.deepEqual(await userSettings(db, 'u1'), { agent_cmd: null });

    const ins1 = await upsertInstallationRow(db, 'u1', { id: 101, accountLogin: 'acme', accountType: 'Organization' });
    const ins1Again = await upsertInstallationRow(db, 'u1', { id: 101, accountLogin: 'acme-renamed', accountType: 'Organization' });
    assert.equal(ins1Again, ins1);
    const ins2 = await upsertInstallationRow(db, 'u2', { id: 101, accountLogin: 'other-acct', accountType: 'User' });
    assert.notEqual(ins2, ins1);
    const active1 = await listActiveInstallations(db, 'u1');
    assert.equal(active1.length, 1);
    assert.equal(active1[0]?.account_login, 'acme-renamed');
    assert.equal((await listActiveInstallations(db, 'u2')).length, 1);
    assert.ok(await installationRowByGithubId(db, 101));

    await revokeInstallationForUserGithubId(db, 'u2', 101);
    assert.equal((await listActiveInstallations(db, 'u1')).length, 1, 'revoking another workspace leaves u1 active');
    assert.equal((await listActiveInstallations(db, 'u2')).length, 0);

    assert.equal(await insertWebhookDelivery(db, { delivery: 'd-1', event: 'push', action: null }), true);
    assert.equal(await insertWebhookDelivery(db, { delivery: 'd-1', event: 'push', action: null }), false);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM webhook_events'))?.n), 1);

    const repoA = await upsertRepoForUser(db, '/data', 'u1', {
      source: 'github', installationId: ins1, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/remote-ws', defaultBranch: 'main',
    });
    assert.equal(repoA.existed, false);
    const updated = await upsertRepoForUser(db, '/data', 'u1', {
      source: 'github', installationId: ins1, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/other-ws', defaultBranch: 'develop',
    });
    assert.equal(updated.existed, true);
    assert.equal(updated.repoId, repoA.repoId);
    const afterUpdate = await db.get('SELECT workspace, default_branch FROM repos WHERE id = $1', [repoA.repoId]) as { workspace: string; default_branch: string };
    assert.equal(afterUpdate.workspace, '/tmp/remote-ws', 'reconnect preserves existing GitHub workspace');
    assert.equal(afterUpdate.default_branch, 'develop');

    const repoB = await upsertRepoForUser(db, '/data', 'u2', {
      source: 'github', installationId: ins2, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/u2-ws', defaultBranch: 'main',
    });
    assert.equal((await listMonitoredReposByFullNameForUser(db, 'u1', 'acme/app')).length, 1);
    assert.equal((await listMonitoredReposByFullNameForUser(db, 'u2', 'acme/app')).length, 1);

    await removeRepoByFullNameForUser(db, 'u1', 'acme/app');
    assert.equal((await listMonitoredReposByFullNameForUser(db, 'u1', 'acme/app')).length, 0);
    assert.equal((await listMonitoredReposByFullNameForUser(db, 'u2', 'acme/app')).length, 1);

    const localRepo = await upsertRepoForUser(db, '/data', 'u1', {
      source: 'local', installationId: null, owner: 'o', name: 'local',
      fullName: 'o/local', workspace: '/tmp/local', defaultBranch: 'main',
    });
    await revokeInstallationByGithubId(db, 101);
    assert.equal((await listActiveInstallations(db, 'u1')).length, 0);
    assert.equal((await listActiveInstallations(db, 'u2')).length, 0);
    assert.equal(await installationRowByGithubId(db, 101), null);
    await removeReposForInstallationGithubId(db, 101);
    assert.ok((await db.get('SELECT removed_at FROM repos WHERE id = $1', [repoB.repoId]) as { removed_at: string | null }).removed_at);
    assert.equal(
      (await db.get('SELECT removed_at FROM repos WHERE id = $1', [localRepo.repoId]) as { removed_at: string | null }).removed_at,
      null,
      'local repositories are not linked to GitHub installations',
    );

    const prRepo1 = await upsertRepoForUser(db, '/data', 'u1', {
      source: 'local', installationId: null, owner: 'acme', name: 'shared',
      fullName: 'acme/shared', workspace: '/tmp/shared-1', defaultBranch: 'main',
    });
    const prRepo2 = await upsertRepoForUser(db, '/data', 'u2', {
      source: 'local', installationId: null, owner: 'acme', name: 'shared',
      fullName: 'acme/shared', workspace: '/tmp/shared-2', defaultBranch: 'main',
    });
    await seedPullRequest(db, { id: 'pr1', userId: 'u1', repoId: prRepo1.repoId, number: 7, state: 'open' });
    await seedPullRequest(db, { id: 'pr2', userId: 'u2', repoId: prRepo2.repoId, number: 7, state: 'open' });
    await updatePullRequestStateByNumberForRepoFullName(db, 'u1', 'acme/shared', 7, 'merged');
    assert.equal((await db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr1']) as { state: string }).state, 'merged');
    assert.equal((await db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr2']) as { state: string }).state, 'open');

    await assert.rejects(withInstrument(db, {
      failWhen: (sql) => sql.includes('INSERT INTO installations'),
    }, () => upsertInstallationRow(db, 'u1', { id: 999, accountLogin: 'fail', accountType: 'User' })), /injected persistence failure/);
    assert.equal(await installationRowByGithubId(db, 999), null);

    await assert.rejects(withInstrument(db, {
      failWhen: (sql) => sql.includes('INSERT INTO webhook_events'),
    }, () => insertWebhookDelivery(db, { delivery: 'd-fail', event: 'push', action: null })), /injected persistence failure/);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM webhook_events'))?.n), 1);

    await assert.rejects(withInstrument(db, {
      failWhen: (sql) => sql.includes('INSERT INTO user_settings'),
    }, () => setUserAgentCmd(db, 'u1', 'should-not-write')), /injected persistence failure/);
    assert.deepEqual(await userSettings(db, 'u1'), { agent_cmd: null });

    await assert.rejects(withInstrument(db, {
      failWhen: (sql) => sql.includes('UPDATE pull_requests SET state'),
    }, () => updatePullRequestStateByNumberForRepoFullName(db, 'u1', 'acme/shared', 7, 'closed')), /injected persistence failure/);
    assert.equal((await db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr1']) as { state: string }).state, 'merged');
  } finally {
    await db.close();
  }
});

test('GitHub webhook route validates signatures, deduplicates deliveries, and awaits processing', async () => {
  const h = await startServer({ GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET });
  try {
    await seedUser(h.db, 'u1');
    await seedUser(h.db, 'u2');
    const ins1 = await upsertInstallationRow(h.db, 'u1', { id: 9001, accountLogin: 'acme', accountType: 'Organization' });
    const repo1 = await upsertRepoForUser(h.db, '/data', 'u1', {
      source: 'github', installationId: ins1, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/app', defaultBranch: 'main',
    });
    const ins2 = await upsertInstallationRow(h.db, 'u2', { id: 9002, accountLogin: 'other', accountType: 'User' });
    const repo2 = await upsertRepoForUser(h.db, '/data', 'u2', {
      source: 'github', installationId: ins2, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/app2', defaultBranch: 'main',
    });
    await seedPullRequest(h.db, { id: 'pr_u1', userId: 'u1', repoId: repo1.repoId, number: 7, state: 'open' });
    await seedPullRequest(h.db, { id: 'pr_u2', userId: 'u2', repoId: repo2.repoId, number: 7, state: 'open' });

    const invalid = await sendWebhook(h.base, WEBHOOK_SECRET, {
      delivery: 'bad-1', event: 'push', body: '{}', signature: 'sha256=deadbeef',
    });
    assert.equal(invalid.status, 401);
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM webhook_events'))?.n), 0);

    const emptyBody = '{}';
    const missingHeaders = await fetch(`${h.base}/webhooks/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': webhookSignature(WEBHOOK_SECRET, emptyBody) },
      body: emptyBody,
    });
    assert.equal(missingHeaders.status, 400);

    const pushBody = JSON.stringify({
      ref: 'refs/heads/main',
      installation: { id: 9001 },
      repository: { full_name: 'acme/app' },
    });
    const pushSqls: string[] = [];
    const pushed = await withInstrument(h.db, { onSql: (sql) => pushSqls.push(sql) }, () =>
      sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'push-1', event: 'push', body: pushBody }));
    assert.equal(pushed.status, 202);
    assert.deepEqual(await pushed.json(), { ok: true });
    const deliveryInsert = pushSqls.findIndex((sql) => sql.includes('INSERT INTO webhook_events'));
    const jobInsert = pushSqls.findIndex((sql) => sql.includes('INSERT INTO jobs'));
    assert.ok(deliveryInsert >= 0, 'delivery dedupe insert executes');
    assert.ok(jobInsert > deliveryInsert, 'webhook processing runs after delivery persistence');
    const jobs = await h.db.all("SELECT user_id, payload FROM jobs WHERE type = 'sync_repo'") as Array<{ user_id: string; payload: string }>;
    assert.equal(jobs.length, 1, 'push is processed before the response resolves');
    assert.equal(jobs[0]?.user_id, 'u1');
    assert.deepEqual(JSON.parse(jobs[0]?.payload ?? '{}'), { repoId: repo1.repoId });

    const duplicateSqls: string[] = [];
    const duplicate = await withInstrument(h.db, { onSql: (sql) => duplicateSqls.push(sql) }, () =>
      sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'push-1', event: 'push', body: pushBody }));
    assert.equal(duplicate.status, 202);
    assert.deepEqual(await duplicate.json(), { ok: true, duplicate: true });
    assert.equal(duplicateSqls.some((sql) => sql.includes('INSERT INTO jobs')), false);
    assert.equal(Number((await h.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'sync_repo'"))?.n), 1);
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM webhook_events'))?.n), 1);

    const prBody = JSON.stringify({
      action: 'closed',
      installation: { id: 9001 },
      repository: { full_name: 'acme/app' },
      pull_request: { number: 7, state: 'closed', merged: false },
    });
    const prRes = await sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'pr-1', event: 'pull_request', body: prBody });
    assert.equal(prRes.status, 202);
    assert.equal((await h.db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr_u1']) as { state: string }).state, 'closed');
    assert.equal((await h.db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr_u2']) as { state: string }).state, 'open');

    const deleteBody = JSON.stringify({ action: 'deleted', installation: { id: 9002 } });
    const deleted = await sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'ins-1', event: 'installation', body: deleteBody });
    assert.equal(deleted.status, 202);
    assert.equal((await listActiveInstallations(h.db, 'u2')).length, 0);
    assert.ok((await h.db.get('SELECT removed_at FROM repos WHERE id = $1', [repo2.repoId]) as { removed_at: string | null }).removed_at);
    assert.equal(
      (await h.db.get('SELECT removed_at FROM repos WHERE id = $1', [repo1.repoId]) as { removed_at: string | null }).removed_at,
      null,
      'deleting one installation must not remove another workspace repository',
    );

    const removeBody = JSON.stringify({
      action: 'removed',
      installation: { id: 9001 },
      repositories_removed: [{ full_name: 'acme/app' }],
    });
    const removed = await sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'repo-1', event: 'installation_repositories', body: removeBody });
    assert.equal(removed.status, 202);
    assert.ok((await h.db.get('SELECT removed_at FROM repos WHERE id = $1', [repo1.repoId]) as { removed_at: string | null }).removed_at);
  } finally {
    await h.stop();
  }
});

test('GitHub webhook processing failures return generic 500s and never claim success', async () => {
  const h = await startServer({ GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET });
  try {
    await seedUser(h.db, 'u1');
    const ins = await upsertInstallationRow(h.db, 'u1', { id: 9001, accountLogin: 'acme', accountType: 'Organization' });
    const repo = await upsertRepoForUser(h.db, '/data', 'u1', {
      source: 'github', installationId: ins, owner: 'acme', name: 'app',
      fullName: 'acme/app', workspace: '/tmp/app', defaultBranch: 'main',
    });
    const pushBody = JSON.stringify({
      ref: 'refs/heads/main',
      installation: { id: 9001 },
      repository: { full_name: 'acme/app' },
    });

    const dedupeFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('INSERT INTO webhook_events'),
    }, () => sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'fail-dedupe', event: 'push', body: pushBody }));
    assert.equal(dedupeFailure.status, 500);
    const dedupeText = await dedupeFailure.text();
    assert.match(dedupeText, /The request failed/);
    assert.equal(dedupeText.includes('injected'), false);
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM webhook_events'))?.n), 0);
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM jobs'))?.n), 0);

    const processFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('INSERT INTO jobs'),
    }, () => sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'fail-process', event: 'push', body: pushBody }));
    assert.equal(processFailure.status, 500);
    const processText = await processFailure.text();
    assert.match(processText, /The request failed/);
    assert.equal(processText.includes('injected'), false);
    assert.equal(
      Number((await h.db.get("SELECT COUNT(*) AS n FROM webhook_events WHERE delivery = 'fail-process'"))?.n),
      0,
      'delivery dedupe rolls back with the failed processing transaction',
    );
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM jobs'))?.n), 0);

    // A processing failure rolls back the delivery row, so a GitHub retry is processed normally.
    const retry = await sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'fail-process', event: 'push', body: pushBody });
    assert.equal(retry.status, 202);
    assert.deepEqual(await retry.json(), { ok: true });
    assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM jobs'))?.n), 1);

    await seedPullRequest(h.db, { id: 'pr_fail', userId: 'u1', repoId: repo.repoId, number: 7, state: 'open' });
    const prBody = JSON.stringify({
      action: 'closed',
      installation: { id: 9001 },
      repository: { full_name: 'acme/app' },
      pull_request: { number: 7, state: 'closed', merged: false },
    });
    const prFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('UPDATE pull_requests SET state'),
    }, () => sendWebhook(h.base, WEBHOOK_SECRET, { delivery: 'fail-pr', event: 'pull_request', body: prBody }));
    assert.equal(prFailure.status, 500);
    assert.equal((await h.db.get('SELECT state FROM pull_requests WHERE id = $1', ['pr_fail']) as { state: string }).state, 'open');
  } finally {
    await h.stop();
  }
});

test('async settings and agent resolution callers await reads before responding or failing', async () => {
  const h = await startServer({ DRIFTLOCK_ALLOW_LOCAL_AUTH: '1' });
  try {
    await seedUser(h.db, 'u1');
    const key = (await createApiKey(h.db, { userId: 'u1', name: 'writer', scopes: ['write'] })).rawKey;
    const auth = { authorization: `Bearer ${key}` };

    const settingsFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('FROM workspace_ai_settings'),
    }, () => fetch(`${h.base}/api/ai/settings`, { headers: auth }));
    assert.equal(settingsFailure.status, 500);

    const auditFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('FROM audit_events'),
    }, () => fetch(`${h.base}/api/ai/audit`, { headers: auth }));
    assert.equal(auditFailure.status, 500);

    const overrideReadFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('SELECT agent_cmd FROM user_settings'),
    }, () => fetch(`${h.base}/api/v1/settings`, { headers: auth }));
    assert.equal(overrideReadFailure.status, 500);

    const write = await fetch(`${h.base}/api/v1/settings/agent`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ agentCmd: 'local-agent --ok' }),
    });
    assert.equal(write.status, 200);
    assert.deepEqual(await userSettings(h.db, 'u1'), { agent_cmd: 'local-agent --ok' });

    const writeFailure = await withInstrument(h.db, {
      failWhen: (sql) => sql.includes('INSERT INTO user_settings'),
    }, () => fetch(`${h.base}/api/v1/settings/agent`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ agentCmd: 'changed --cmd' }),
    }));
    assert.equal(writeFailure.status, 500);
    assert.deepEqual(await userSettings(h.db, 'u1'), { agent_cmd: 'local-agent --ok' });

    await assert.rejects(withInstrument(h.db, {
      failWhen: (sql) => sql.includes('SELECT agent_cmd FROM user_settings'),
    }, () => agentConfiguredFor(h.db, h.config, 'u1')), /injected persistence failure/);
  } finally {
    await h.stop();
  }
});
