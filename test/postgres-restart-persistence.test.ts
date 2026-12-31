import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  createApiKey,
  getCredentialById,
  recordAudit,
  saveByokCredential,
  setWorkspaceAiMode,
} from '../be/src/backend/ai/credentials.ts';
import { createSession, csrfFor, ensureLocalUser, SESSION_COOKIE, upsertGithubUser } from '../be/src/backend/auth.ts';
import { encryptSecret, decryptSecret } from '../be/src/backend/crypto.ts';
import { insertWebhookDelivery, openDatabase, nowIso, setUserAgentCmd, type Database } from '../be/src/backend/db.ts';
import { enqueueJob } from '../be/src/backend/jobs.ts';
import {
  PROCESS_SECRET,
  ROOT,
  backendEnv,
  parseLogLines,
  reservePort,
  spawnBackend,
  waitFor,
  waitForExit,
  waitForHealth,
  type SpawnedBackend,
} from './helpers/backend-process.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';

/**
 * Phase 2B.5 §4 — restart persistence.
 *
 * One fresh PostgreSQL database, one seeded set of rows covering every
 * persistence domain, and four real `be/src/backend/main.ts` lifetimes (initial
 * boot plus three SIGTERM restarts). After every restart the suite re-reads
 * each domain through the running API (or, where no read endpoint exists,
 * through a fresh connection) and re-verifies that `INIFORE_SECRET` still
 * decrypts what it encrypted.
 *
 * The auto-sync scheduler is enabled so each restart must also bring the
 * scheduler and the real worker back up: they enqueue and execute a local
 * repository sync (a workspace on disk, no network, no GitHub credentials).
 */

// The suite encrypts with exactly the secret `backendEnv` hands the spawned
// backend: preservation across restarts is only meaningful if both sides agree.
const SECRET = PROCESS_SECRET;
const WRONG_SECRET = 'phase2b5-wrong-secret';
const OAUTH_TOKEN = 'gho_restart_persistence_token';
const AGENT_KEY = 'sk-restart-persistence-key';
const REPO_SYNC_ID = 'repo_restart_sync';
const REPO_STATIC_ID = 'repo_restart_static';
const DRIFT_ID = 'drift_restart';
const SOURCE_ID = 'src_restart_1';
const SYNC_DEDUPE = `sync:${REPO_SYNC_ID}`;

interface Seeded {
  userId: string;
  sessionToken: string;
  csrf: string;
  activeKey: string;
  revokedKey: string;
  credentialId: string;
  jobOkId: string;
  jobBadId: string;
}

async function count(db: Database, sql: string, params: unknown[] = []): Promise<number> {
  const row = await db.get(sql, params);
  return Number(row?.['count'] ?? row?.['n'] ?? 0);
}

async function seed(db: Database, workspaceSync: string, workspaceStatic: string): Promise<Seeded> {
  const user = await ensureLocalUser(db);
  const session = await createSession(db, user.id);
  const activeKey = await createApiKey(db, { userId: user.id, name: 'restart-active', scopes: ['read', 'write'] });
  const revokedKey = await createApiKey(db, { userId: user.id, name: 'restart-revoked', scopes: ['read'] });
  await db.run('UPDATE api_keys SET revoked_at = $1 WHERE id = $2', [nowIso(), revokedKey.id]);

  // The same writer the GitHub OAuth callback uses: an encrypted token at rest.
  await upsertGithubUser(
    db,
    { id: 7777, login: 'local-operator', name: 'Local Operator', email: null, avatarUrl: null },
    encryptSecret(SECRET, OAUTH_TOKEN),
  );

  const now = nowIso();
  await db.run(
    `INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at, last_synced_at, last_sync_status)
     VALUES ($1, $2, 'local', 'acme', 'restart-sync', 'acme/restart-sync', $3, true, $4, $4, 'ok')`,
    [REPO_SYNC_ID, user.id, workspaceSync, now],
  );
  await db.run(
    `INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, monitoring, created_at, test_cmd, agent_cmd, agent_provider, agent_model, agent_timeout_ms, max_rounds)
     VALUES ($1, $2, 'local', 'acme', 'restart-static', 'acme/restart-static', $3, false, $4, 'node --test', 'node --test', 'anthropic', 'claude-restart', 45000, 4)`,
    [REPO_STATIC_ID, user.id, workspaceStatic, now],
  );
  await db.run(
    `INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
     VALUES ($1, $2, 'openai', 'registry', 'OpenAI', 'https://api.openai.com/v2/spec.json', 'detected', $3)`,
    [SOURCE_ID, REPO_STATIC_ID, now],
  );
  await db.run('INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES ($1, $2, $3, $4)', [
    REPO_STATIC_ID,
    'agent_api_key',
    encryptSecret(SECRET, AGENT_KEY),
    now,
  ]);

  await db.run(
    `INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
     VALUES ($1, $2, $3, 'openai', 'restart-event', $4, 'registry', 'purchase_cost changed shape', 'breaking', $5, '{}'::jsonb, '[]'::jsonb, $5)`,
    [DRIFT_ID, REPO_STATIC_ID, user.id, SOURCE_ID, now],
  );
  await db.run(
    `INSERT INTO evidence (id, repo_id, source_id, provider, kind, hash, fetched_at, url, body)
     VALUES ($1, $2, $3, 'openai', 'spec', 'sha256:restart', $4, 'https://api.openai.com/v2/spec.json', $5)`,
    ['ev_restart', REPO_STATIC_ID, SOURCE_ID, now, JSON.stringify({ openapi: '3.0.0', paths: {} })],
  );
  await db.run(
    `INSERT INTO investigations (id, drift_id, repo_id, user_id, status, classification, confidence, summary, impacted_files, verified_locations, created_at, started_at, finished_at)
     VALUES ($1, $2, $3, $4, 'succeeded', 'affected', 'high', 'restart investigation', '[]'::jsonb, '[]'::jsonb, $5, $5, $5)`,
    ['inv_restart', DRIFT_ID, REPO_STATIC_ID, user.id, now],
  );
  const report = JSON.stringify({
    summary: 'restart remediation',
    proof: { gates: [{ name: 'red', passed: true, detail: 'tests failed before the fix' }] },
  });
  await db.run(
    `INSERT INTO remediations (id, drift_id, investigation_id, repo_id, user_id, status, report, diff, changed_files, created_at, started_at, finished_at)
     VALUES ($1, $2, $3, $4, $5, 'succeeded', $6, 'diff --git a/x b/x', '[]'::jsonb, $7, $7, $7)`,
    ['rem_restart', DRIFT_ID, 'inv_restart', REPO_STATIC_ID, user.id, report, now],
  );
  await db.run(
    `INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, url, number, branch, title, state, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'created', $5, 7, 'drift/restart-fix', 'fix purchase_cost', 'open', $6, $6)`,
    ['pr_restart', 'rem_restart', REPO_STATIC_ID, user.id, 'https://github.com/acme/restart-static/pull/7', now],
  );

  const seededSync = await enqueueJob(db, { userId: user.id, type: 'sync_repo', payload: { repoId: REPO_STATIC_ID } });
  await db.run(
    `UPDATE jobs SET status = 'succeeded', attempt = 1, progress = 100, message = 'done', result = '{"seeded":true}', finished_at = $1, updated_at = $1 WHERE id = $2`,
    [now, seededSync.id],
  );
  const seededBad = await enqueueJob(db, { userId: user.id, type: 'investigate', payload: { driftId: DRIFT_ID } });
  await db.run(
    `UPDATE jobs SET status = 'failed', attempt = 1, message = 'failed', error = 'seeded failure', finished_at = $1, updated_at = $1 WHERE id = $2`,
    [now, seededBad.id],
  );

  const credential = await saveByokCredential(db, {
    userId: user.id,
    provider: 'openai',
    model: 'gpt-4o-mini',
    apiKey: AGENT_KEY,
    baseUrl: null,
    secret: SECRET,
  });
  await setWorkspaceAiMode(db, user.id, 'byok', null);
  await setUserAgentCmd(db, user.id, 'node --test restart-check');
  await recordAudit(db, {
    userId: user.id,
    actor: 'user',
    action: 'restart.seed',
    targetType: 'workspace',
    metadata: { note: 'phase2b5' },
  });
  await db.run(
    `INSERT INTO ai_usage (id, user_id, stage, mode, provider, model, input_tokens, output_tokens, total_tokens, estimated_cost_usd, status, created_at)
     VALUES ($1, $2, 'investigate', 'byok', 'openai', 'gpt-4o-mini', 100, 20, 120, 0.000400, 'ok', $3)`,
    ['usage_restart', user.id, now],
  );
  await db.run(
    `INSERT INTO installations (id, user_id, installation_id, account_login, account_type, created_at)
     VALUES ($1, $2, 424242, 'acme', 'User', $3)`,
    ['inst_restart', user.id, now],
  );
  const inserted = await insertWebhookDelivery(db, { delivery: 'restart-delivery', event: 'ping', action: null });
  assert.equal(inserted, true, 'the seeded webhook delivery must be new');

  return {
    userId: user.id,
    sessionToken: session.token,
    csrf: csrfFor(SECRET, session.session.id),
    activeKey: activeKey.rawKey,
    revokedKey: revokedKey.rawKey,
    credentialId: credential.id,
    jobOkId: seededSync.id,
    jobBadId: seededBad.id,
  };
}

interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
  text: string;
}

async function api(base: string, path: string, init: RequestInit = {}): Promise<ApiResponse> {
  const response = await fetch(`${base}${path}`, init);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Non-JSON responses are reported through `text`.
  }
  return { status: response.status, body, text };
}

function bearer(key: string): Record<string, string> {
  return { authorization: `Bearer ${key}` };
}

async function verifyCycle(input: {
  cycle: number;
  base: string;
  db: Database;
  seeded: Seeded;
  bootAt: string;
}): Promise<void> {
  const { cycle, base, db, seeded } = input;
  const at = (label: string): string => `cycle ${cycle}: ${label}`;

  // --- Authentication: API key, session, login, revocation, CSRF ---
  const meKey = await api(base, '/api/v1/auth/me', { headers: bearer(seeded.activeKey) });
  assert.equal(meKey.status, 200, at('api-key auth must survive the restart'));
  assert.equal(meKey.body['via'], 'api-key');

  const meSession = await api(base, '/api/v1/auth/me', {
    headers: { cookie: `${SESSION_COOKIE}=${seeded.sessionToken}` },
  });
  assert.equal(meSession.status, 200, at('pre-restart session cookie must still authenticate'));
  assert.equal(meSession.body['via'], 'session');

  const login = await fetch(`${base}/api/v1/auth/local`, { method: 'POST', headers: { origin: base } });
  assert.equal(login.status, 200, at('local login must work after the restart'));
  const setCookie = login.headers.get('set-cookie') ?? '';
  const freshToken = /^dl_session=([^;]+)/.exec(setCookie)?.[1];
  assert.ok(freshToken, at(`login must set a session cookie (got: ${setCookie})`));
  const meFresh = await api(base, '/api/v1/auth/me', { headers: { cookie: `${SESSION_COOKIE}=${freshToken}` } });
  assert.equal(meFresh.status, 200, at('freshly logged-in session must authenticate'));
  assert.equal(meFresh.body['via'], 'session');

  const revoked = await api(base, '/api/v1/auth/me', { headers: bearer(seeded.revokedKey) });
  assert.equal(revoked.status, 401, at('a revoked key must stay revoked'));

  const noCsrf = await api(base, '/api/v1/repos/local', {
    method: 'POST',
    headers: { cookie: `${SESSION_COOKIE}=${seeded.sessionToken}`, 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ path: '/nonexistent/csrf-check', name: 'csrf-check' }),
  });
  assert.equal(noCsrf.status, 403, at('session writes without a CSRF token must be refused'));
  const withCsrf = await api(base, '/api/v1/repos/local', {
    method: 'POST',
    headers: {
      cookie: `${SESSION_COOKIE}=${seeded.sessionToken}`,
      'x-csrf-token': seeded.csrf,
      'content-type': 'application/json',
      origin: base,
    },
    body: JSON.stringify({ path: '/nonexistent/csrf-check', name: 'csrf-check' }),
  });
  assert.equal(withCsrf.status, 400, at('a valid pre-restart CSRF token must be accepted (validation reached)'));

  // --- Repositories, sources, per-repo settings (encrypted key) ---
  const repos = await api(base, '/api/v1/repos', { headers: bearer(seeded.activeKey) });
  assert.equal(repos.status, 200, at('repo list must survive the restart'));
  const repoIds = ((repos.body['repos'] as Array<Record<string, unknown>>) ?? []).map((repo) => String(repo['id']));
  assert.deepEqual(repoIds.sort(), [REPO_SYNC_ID, REPO_STATIC_ID].sort(), at('both repos must persist'));

  const staticRepo = await api(base, `/api/v1/repos/${REPO_STATIC_ID}`, { headers: bearer(seeded.activeKey) });
  assert.equal(staticRepo.status, 200, at('repo detail must survive the restart'));
  const sources = (staticRepo.body['sources'] as Array<Record<string, unknown>>) ?? [];
  assert.ok(sources.some((source) => String(source['url']).includes('api.openai.com')), at('repo sources must persist'));
  const settings = staticRepo.body['settings'] as Record<string, unknown> | undefined;
  assert.equal(settings?.['hasAgentApiKey'], true, at('the encrypted repo agent key must still be present'));

  // --- Drift, investigation, remediation, PR ---
  const changes = await api(base, '/api/v1/changes', { headers: bearer(seeded.activeKey) });
  assert.equal(changes.status, 200, at('change list must survive the restart'));
  const items = (changes.body['items'] as Array<Record<string, unknown>>) ?? [];
  const drift = items.find((item) => String(item['id']) === DRIFT_ID);
  assert.ok(drift, at('the seeded drift event must persist'));
  assert.equal(drift?.['severity'], 'breaking');

  const change = await api(base, `/api/v1/changes/${DRIFT_ID}`, { headers: bearer(seeded.activeKey) });
  assert.equal(change.status, 200, at('change detail must survive the restart'));
  const aiBlock = change.body['ai'] as Record<string, unknown> | undefined;
  const investigation = aiBlock?.['investigation'] as Record<string, unknown> | undefined;
  assert.equal(investigation?.['status'], 'succeeded', at('the investigation must persist'));
  const remediation = change.body['remediation'] as Record<string, unknown> | undefined;
  const gates = (remediation?.['gates'] as Array<Record<string, unknown>>) ?? [];
  assert.ok(gates.some((gate) => gate['name'] === 'red' && gate['passed'] === true), at('remediation proof gates must persist'));

  const pulls = await api(base, '/api/v1/pulls', { headers: bearer(seeded.activeKey) });
  assert.equal(pulls.status, 200, at('pull request list must survive the restart'));
  const pull = ((pulls.body['pulls'] as Array<Record<string, unknown>>) ?? []).find((entry) => String(entry['id']) === 'pr_restart');
  assert.equal(pull?.['status'], 'created', at('the seeded pull request must persist'));
  assert.equal(pull?.['number'], 7);

  // --- Settings: AI mode/credentials, API keys, agent override ---
  const settingsResponse = await api(base, '/api/v1/settings', { headers: bearer(seeded.activeKey) });
  assert.equal(settingsResponse.status, 200, at('settings must survive the restart'));
  const ai = settingsResponse.body['ai'] as Record<string, unknown>;
  assert.equal(ai?.['mode'], 'byok', at('workspace AI mode must persist'));
  const credentials = (ai?.['credentials'] as Array<Record<string, unknown>>) ?? [];
  assert.ok(credentials.some((entry) => entry['provider'] === 'openai'), at('the BYOK credential must persist'));
  assert.equal(settingsResponse.text.includes(AGENT_KEY), false, at('the raw AI key must never be echoed'));
  const apiKeys = (settingsResponse.body['apiKeys'] as Array<Record<string, unknown>>) ?? [];
  const keyNames = apiKeys.map((key) => String(key['name']));
  assert.ok(keyNames.includes('restart-active'), at('the active API key must persist'));
  assert.ok(keyNames.includes('restart-revoked'), at('the revoked API key row must persist'));
  const agent = settingsResponse.body['agent'] as Record<string, unknown>;
  assert.equal(agent?.['hasOverride'], true, at('the per-account agent command must persist'));

  // --- Jobs (terminal rows untouched by recovery) ---
  for (const [label, jobId, status, attempt] of [
    ['succeeded', seeded.jobOkId, 'succeeded', 1],
    ['failed', seeded.jobBadId, 'failed', 1],
  ] as const) {
    const job = await api(base, `/api/v1/jobs/${jobId}`, { headers: bearer(seeded.activeKey) });
    assert.equal(job.status, 200, at(`the seeded ${label} job must be readable`));
    assert.equal(job.body['status'], status, at(`the seeded ${label} job status must not change`));
    assert.equal(job.body['attempt'], attempt, at(`the seeded ${label} job attempt must not change`));
  }

  const dashboard = await api(base, '/api/v1/dashboard', { headers: bearer(seeded.activeKey) });
  assert.equal(dashboard.status, 200, at('dashboard must survive the restart'));

  // --- Scheduler + worker are live again: a real local sync runs ---
  await waitFor(async () => {
    const row = await db.get(
      `SELECT count(*)::int AS count FROM jobs WHERE dedupe_key = $1 AND status = 'succeeded' AND created_at >= $2`,
      [SYNC_DEDUPE, input.bootAt],
    );
    return Number(row?.['count'] ?? 0) > 0;
  }, 60_000, at('auto-sync job enqueued and executed after the restart'));

  // --- Rows with no read endpoint: verify through a fresh connection ---
  const audit = await count(db, "SELECT count(*)::int AS count FROM audit_events WHERE action = 'restart.seed'");
  assert.equal(audit, 1, at('the audit event must persist'));
  const evidence = await count(db, "SELECT count(*)::int AS count FROM evidence WHERE id = 'ev_restart'");
  assert.equal(evidence, 1, at('the evidence row must persist'));
  const usage = await count(db, "SELECT count(*)::int AS count FROM ai_usage WHERE id = 'usage_restart'");
  assert.equal(usage, 1, at('the AI usage row must persist'));
  const installation = await db.get("SELECT installation_id, revoked_at FROM installations WHERE id = 'inst_restart'");
  assert.equal(Number(installation?.['installation_id']), 424242, at('the installation must persist'));
  assert.equal(installation?.['revoked_at'], null, at('the installation must stay active'));
  const duplicate = await insertWebhookDelivery(db, { delivery: 'restart-delivery', event: 'ping', action: null });
  assert.equal(duplicate, false, at('webhook delivery dedupe must hold after the restart'));

  // --- INIFORE_SECRET preservation: ciphertext at rest, plaintext in memory ---
  const userRow = await db.get('SELECT oauth_token FROM users WHERE id = $1', [seeded.userId]);
  const storedToken = String(userRow?.['oauth_token'] ?? '');
  assert.ok(storedToken.length > 0, at('the OAuth token must be stored'));
  assert.notEqual(storedToken, OAUTH_TOKEN, at('the OAuth token must be encrypted at rest'));
  assert.equal(storedToken.includes(OAUTH_TOKEN), false, at('the OAuth token plaintext must not appear at rest'));
  assert.equal(decryptSecret(SECRET, storedToken), OAUTH_TOKEN, at('the running secret must still decrypt the token'));
  assert.equal(decryptSecret(WRONG_SECRET, storedToken), null, at('a different secret must not decrypt the token'));

  const credential = await getCredentialById(db, SECRET, seeded.userId, seeded.credentialId);
  assert.equal(credential?.apiKey, AGENT_KEY, at('the BYOK credential must decrypt with the preserved secret'));
  const wrongCredential = await getCredentialById(db, WRONG_SECRET, seeded.userId, seeded.credentialId);
  assert.equal(wrongCredential?.apiKey ?? null, null, at('a different secret must not decrypt the credential'));

  const kv = await db.get('SELECT value FROM repo_kv WHERE repo_id = $1 AND key = $2', [REPO_STATIC_ID, 'agent_api_key']);
  assert.equal(decryptSecret(SECRET, String(kv?.['value'] ?? '')), AGENT_KEY, at('the repo agent key must decrypt'));

  // --- Migration bookkeeping: restarts never re-run migrations ---
  const migrations = await count(db, 'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations');
  assert.equal(migrations, 1, at('exactly one migration record must exist after every boot'));
}

test('restart persistence: three real restarts preserve every domain and INIFORE_SECRET', { timeout: 300_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-restart-'));
  const dataDir = join(root, 'data');
  const workspaceSync = join(root, 'sync-repo');
  const workspaceStatic = join(root, 'static-repo');
  await mkdir(workspaceSync, { recursive: true });
  await mkdir(workspaceStatic, { recursive: true });
  // A workspace with no provider SDK imports: the sync pipeline scans it
  // locally and never reaches the network or GitHub.
  await writeFile(join(workspaceSync, 'index.js'), 'export const answer = 42;\n', 'utf8');
  await writeFile(join(workspaceStatic, 'index.js'), 'export const answer = 1;\n', 'utf8');

  const url = await createTestDatabaseUrl();
  const db = await openDatabase(url);
  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    if (backend && backend.child.exitCode === null && backend.child.signalCode === null) {
      backend.child.kill('SIGKILL');
      await backend.exit.catch(() => undefined);
    }
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  const seeded = await seed(db, workspaceSync, workspaceStatic);
  const { port, base } = await reservePort();
  const env = backendEnv({
    port,
    databaseUrl: url,
    dataDir,
    base,
    overrides: {
      INIFORE_ALLOW_LOCAL_AUTH: '1',
      DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
      // The scheduler must come back on every boot and enqueue real work.
      INIFORE_AUTO_SYNC_MS: '1000',
      DRIFTLOCK_AUTO_SYNC_MS: '1000',
    },
  });

  const boot = async (label: string): Promise<string> => {
    const bootAt = nowIso();
    backend = spawnBackend(env, ROOT);
    await waitForHealth(base, 60_000);
    const entries = parseLogLines(backend.logs());
    assert.ok(entries.some((entry) => entry.event === 'listening'), `${label}: backend must listen`);
    assert.equal(entries.some((entry) => entry.event === 'migration_failed'), false, `${label}: ${backend.logs()}`);
    assert.equal(entries.some((entry) => entry.event === 'startup_failed'), false, `${label}: ${backend.logs()}`);
    return bootAt;
  };

  const restart = async (cycle: number): Promise<string> => {
    assert.ok(backend, 'a backend must be running before the restart');
    backend.child.kill('SIGTERM');
    const exit = await waitForExit(backend, 30_000);
    assert.equal(exit.code, 0, `cycle ${cycle - 1}: clean shutdown expected; logs: ${backend.logs()}`);
    const entries = parseLogLines(backend.logs());
    assert.ok(entries.some((entry) => entry.event === 'shutdown_complete'), `cycle ${cycle - 1}: shutdown must complete`);
    return boot(`cycle ${cycle}`);
  };

  // Boot 1 (fresh install) …
  const firstBootAt = await boot('cycle 1');
  await verifyCycle({ cycle: 1, base, db, seeded, bootAt: firstBootAt });

  // … then three real SIGTERM restarts against the same database and data dir.
  for (const cycle of [2, 3, 4]) {
    const bootAt = await restart(cycle);
    await verifyCycle({ cycle, base, db, seeded, bootAt });
  }

  // Every auto-sync run must have succeeded; none may fail or vanish.
  const failedSyncs = await count(db, "SELECT count(*)::int AS count FROM jobs WHERE dedupe_key = $1 AND status = 'failed'", [SYNC_DEDUPE]);
  assert.equal(failedSyncs, 0, 'auto-sync jobs must never fail across restarts');
  const seededOk = await db.get('SELECT status, attempt, result FROM jobs WHERE id = $1', [seeded.jobOkId]);
  assert.equal(seededOk?.['status'], 'succeeded', 'the seeded succeeded job must be untouched at the end');
  // `result` is jsonb: compare parsed content, PostgreSQL re-serializes it.
  assert.deepEqual(JSON.parse(String(seededOk?.['result'] ?? 'null')), { seeded: true });
  const seededBad = await db.get('SELECT status, attempt, error FROM jobs WHERE id = $1', [seeded.jobBadId]);
  assert.equal(seededBad?.['status'], 'failed', 'the seeded failed job must be untouched at the end');
  assert.equal(seededBad?.['error'], 'seeded failure');

  // Final shutdown and cleanup proof.
  assert.ok(backend, 'a backend must be running for the final shutdown');
  backend.child.kill('SIGTERM');
  const finalExit = await waitForExit(backend, 30_000);
  assert.equal(finalExit.code, 0, `final shutdown must be clean; logs: ${backend.logs()}`);
  const finalEntries = parseLogLines(backend.logs());
  assert.ok(finalEntries.some((entry) => entry.event === 'shutdown_complete'), 'final shutdown must complete');
  assert.equal(finalEntries.some((entry) => entry.event === 'migration_failed'), false, backend.logs());
});
