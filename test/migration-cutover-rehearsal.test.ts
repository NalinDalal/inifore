import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Client } from 'pg';
import { migrateSqliteToPostgres, type MigrationReport } from '../scripts/migration/sqliteToPostgres.ts';
import { csrfFor } from '../be/src/backend/auth.ts';
import { decryptSecret, encryptSecret, hashToken } from '../be/src/backend/crypto.ts';
import { openDatabase } from '../be/src/backend/db.ts';
import { MIGRATION_LOCK_KEY } from '../be/src/backend/pg.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';
import { createSourceFixture, insertFixtureRow } from './helpers/sqlite-source-fixture.ts';

const exec = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '..');
const DEMO_REPO = join(ROOT, 'examples', 'stripe-demo', 'repo');
const DEMO_SPECS = join(ROOT, 'examples', 'stripe-demo', 'specs');

const SECRET = 'cutover-rehearsal-secret-value';
const SESSION_TOKEN = 'rehearsal-session-token-alice';
const API_KEY = 'dl_live_rehearsal_key_1234567890abcdef';
const OAUTH_PLAINTEXT = 'gho_rehearsal_oauth_token';
const OPENAI_KEY = 'sk-rehearsal-openai-key';
const ANTHROPIC_KEY = 'sk-ant-rehearsal-key';
const REPO_AGENT_KEY = 'repo-agent-secret-key';
const WEBHOOK_SECRET = 'rehearsal-webhook-secret';

const SECRET_MARKERS = [
  SESSION_TOKEN,
  API_KEY,
  OAUTH_PLAINTEXT,
  OPENAI_KEY,
  ANTHROPIC_KEY,
  REPO_AGENT_KEY,
  WEBHOOK_SECRET,
];

// 37 representative fixture rows plus repo_retry, job_retry, and
// job_interrupted_pr added by the rehearsal fixture.
const EXPECTED_COUNTS: Record<string, number> = {
  users: 2,
  sessions: 2,
  installations: 2,
  repos: 3,
  repo_sources: 2,
  repo_kv: 2,
  evidence: 2,
  drift_events: 2,
  investigations: 2,
  remediations: 2,
  pull_requests: 2,
  jobs: 5,
  user_settings: 1,
  webhook_events: 2,
  remediation_events: 2,
  ai_credentials: 2,
  workspace_ai_settings: 1,
  ai_usage: 2,
  api_keys: 1,
  audit_events: 1,
};

interface ExitResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

interface SpawnedBackend {
  child: ChildProcess;
  exit: Promise<ExitResult>;
  logs: () => string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const { port } = address;
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return port;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch {
      // Retry until the deadline.
    }
    await delay(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

function spawnBackend(env: NodeJS.ProcessEnv, cwd: string): SpawnedBackend {
  let logs = '';
  const child = spawn(process.execPath, ['be/src/backend/main.ts'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
  child.stderr?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
  const exit = new Promise<ExitResult>((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
  });
  return { child, exit, logs: () => logs };
}

async function waitForExit(backend: SpawnedBackend, timeoutMs = 15_000): Promise<ExitResult> {
  return new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      try { backend.child.kill('SIGKILL'); } catch { /* already gone */ }
      rejectExit(new Error(`timed out waiting for backend exit; logs: ${backend.logs()}`));
    }, timeoutMs);
    timer.unref();
    void backend.exit.then(
      (result) => {
        clearTimeout(timer);
        resolveExit(result);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectExit(error);
      },
    );
  });
}

function killBackend(backend: SpawnedBackend | null): void {
  if (!backend) return;
  if (backend.child.exitCode === null && backend.child.signalCode === null) {
    try { backend.child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

async function waitForHealth(base: string): Promise<void> {
  await waitFor(async () => {
    const response = await fetch(`${base}/api/v1/healthz`);
    if (!response.ok) return false;
    const body = await response.json() as Record<string, unknown>;
    return body['ok'] === true && body['database'] === 'ok';
  }, 15_000, 'backend health');
}

async function withClient<T>(url: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function tableCounts(url: string): Promise<Map<string, number>> {
  return withClient(url, async (client) => {
    const tableRows = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const counts = new Map<string, number>();
    for (const row of tableRows.rows) {
      const name = String(row.table_name);
      const quoted = `"${name.replaceAll('"', '""')}"`;
      const countRow = await client.query(`SELECT count(*)::int AS n FROM ${quoted}`);
      counts.set(name, Number(countRow.rows[0]?.n ?? 0));
    }
    return counts;
  });
}

function hashFile(path: string): Promise<string> {
  return readFile(path).then((contents) => createHash('sha256').update(contents).digest('hex'));
}

function assertValidReport(report: MigrationReport): void {
  assert.equal(report.success, true, JSON.stringify(report.errors));
  assert.ok(report.validation.length > 0);
  for (const check of report.validation) {
    assert.equal(check.passed, true, `${check.name}: ${check.detail}`);
  }
  assert.deepEqual(report.errors, []);
}

function assertCredentialFree(value: unknown): void {
  const serialized = JSON.stringify(value);
  assert.equal(serialized.includes('postgres://'), false);
  assert.equal(serialized.includes('postgresql://'), false);
  assert.equal(serialized.includes('inifore:inifore'), false);
  for (const marker of SECRET_MARKERS) {
    assert.equal(serialized.includes(marker), false, `response leaked ${marker}`);
  }
}

function assertLogsCredentialFree(logs: string): void {
  assert.equal(logs.includes('postgres://'), false, 'logs leaked database URL');
  assert.equal(logs.includes('postgresql://'), false, 'logs leaked database URL');
  assert.equal(logs.includes('inifore:inifore'), false, 'logs leaked database credentials');
  for (const marker of SECRET_MARKERS) {
    assert.equal(logs.includes(marker), false, `logs leaked ${marker}`);
  }
}

function backendEnv(input: {
  port: number;
  databaseUrl: string;
  dataDir: string;
  base: string;
}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(input.port),
    HOST: '127.0.0.1',
    DATABASE_URL: input.databaseUrl,
    INIFORE_SECRET: SECRET,
    DRIFTLOCK_SECRET: SECRET,
    INIFORE_PUBLIC_URL: input.base,
    DRIFTLOCK_PUBLIC_URL: input.base,
    INIFORE_FRONTEND_URL: input.base,
    INIFORE_DATA_DIR: input.dataDir,
    DRIFTLOCK_DATA_DIR: input.dataDir,
    INIFORE_ALLOW_LOCAL_AUTH: '0',
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '0',
    INIFORE_ALLOW_LOCAL_REPOS: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
    INIFORE_BOOTSTRAP_TOKEN: '',
    INIFORE_AGENT_CMD: '',
    DRIFTLOCK_AGENT_CMD: '',
    INIFORE_MANAGED_AI_API_KEY: '',
    DRIFTLOCK_MANAGED_AI_API_KEY: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: '',
    INIFORE_MODEL: '',
    DRIFTLOCK_MODEL: '',
    GITHUB_APP_ID: '',
    GITHUB_APP_SLUG: '',
    GITHUB_APP_PRIVATE_KEY: '',
    GITHUB_CLIENT_ID: '',
    GITHUB_CLIENT_SECRET: '',
    GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
    INIFORE_AUTO_SYNC_MS: '0',
    DRIFTLOCK_AUTO_SYNC_MS: '0',
    INIFORE_AUTOPILOT: '0',
    DRIFTLOCK_AUTOPILOT: '0',
    INIFORE_JOB_TIMEOUT_MS: '60000',
    DRIFTLOCK_JOB_TIMEOUT_MS: '60000',
    INIFORE_TEST_CMD: 'true',
    DRIFTLOCK_TEST_CMD: 'true',
  };
}

function prepareFixture(path: string, workspace: string): void {
  const now = new Date();
  const nowIso = now.toISOString();
  const futureIso = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const oldIso = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  const oldHeartbeat = new Date(now.getTime() - 2 * 60 * 1000).toISOString();

  createSourceFixture(path);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = OFF');

    // Existing encrypted material must survive because INIFORE_SECRET is stable.
    db.prepare('UPDATE users SET oauth_token = ? WHERE id = ?')
      .run(encryptSecret(SECRET, OAUTH_PLAINTEXT), 'usr_1');
    db.prepare('UPDATE ai_credentials SET api_key = ?, updated_at = ? WHERE id = ?')
      .run(encryptSecret(SECRET, OPENAI_KEY), nowIso, 'cred_1');
    db.prepare('UPDATE ai_credentials SET api_key = ?, updated_at = ? WHERE id = ?')
      .run(encryptSecret(SECRET, ANTHROPIC_KEY), nowIso, 'cred_2');
    db.prepare("UPDATE workspace_ai_settings SET mode = 'byok', updated_at = ? WHERE user_id = ?")
      .run(nowIso, 'usr_1');

    // Sessions and API keys store hashes/ids only; seed known raw credentials.
    db.prepare('UPDATE sessions SET id = ?, created_at = ?, expires_at = ? WHERE user_id = ?')
      .run(hashToken(SESSION_TOKEN), nowIso, futureIso, 'usr_1');
    db.prepare('UPDATE api_keys SET key_hash = ?, prefix = ?, scopes = ?, created_at = ?, expires_at = ?, revoked_at = NULL WHERE id = ?')
      .run(hashToken(API_KEY), 'dl_live_', '["read","write"]', nowIso, null, 'key_1');

    // The fixture's queued investigate job is synthetic. Quiesce it so the
    // rehearsal never calls a real provider; queued work is exercised through
    // the isolated sync jobs below.
    db.prepare("UPDATE jobs SET status = 'succeeded', progress = 100, message = 'done', result = '{\"ok\":true}', error = NULL, attempt = 1, finished_at = ?, updated_at = ? WHERE id = 'job_2'")
      .run(nowIso, nowIso);

    insertFixtureRow(db, 'repos', {
      id: 'repo_retry',
      user_id: 'usr_1',
      installation_id: null,
      source: 'local',
      owner: 'local',
      name: 'retry-repo',
      full_name: 'local/retry-repo',
      workspace,
      default_branch: 'main',
      monitoring: 1,
      created_at: oldIso,
      removed_at: null,
      last_synced_at: null,
      last_sync_status: null,
      last_sync_error: null,
      test_cmd: null,
      agent_cmd: null,
      agent_provider: null,
      agent_model: null,
      agent_timeout_ms: null,
      max_rounds: null,
      provider_override: null,
    });

    // Safe retryable work interrupted by the source shutdown: startup recovery
    // must requeue and complete it.
    insertFixtureRow(db, 'jobs', {
      id: 'job_retry',
      user_id: 'usr_1',
      type: 'sync_repo',
      status: 'running',
      progress: 10,
      message: 'running before cutover',
      payload: '{"repoId":"repo_retry"}',
      result: null,
      error: null,
      attempt: 1,
      max_attempts: 3,
      dedupe_key: null,
      created_at: oldIso,
      updated_at: oldIso,
      started_at: oldIso,
      finished_at: null,
      heartbeat_at: oldHeartbeat,
    });

    // One-shot external work cannot safely be repeated: startup recovery must
    // mark it failed for manual review rather than rerunning PR creation.
    insertFixtureRow(db, 'jobs', {
      id: 'job_interrupted_pr',
      user_id: 'usr_1',
      type: 'create_pr',
      status: 'running',
      progress: 50,
      message: 'opening PR before cutover',
      payload: '{"driftId":"drift_1"}',
      result: null,
      error: null,
      attempt: 1,
      max_attempts: 1,
      dedupe_key: null,
      created_at: oldIso,
      updated_at: oldIso,
      started_at: oldIso,
      finished_at: null,
      heartbeat_at: oldHeartbeat,
    });
  } finally {
    db.close();
  }
}

async function waitForJob(
  base: string,
  headers: Record<string, string>,
  jobId: string,
  timeoutMs = 30_000,
): Promise<Record<string, unknown>> {
  let latest: Record<string, unknown> = {};
  await waitFor(async () => {
    const response = await fetch(`${base}/api/v1/jobs/${jobId}`, { headers });
    if (!response.ok) return false;
    latest = await response.json() as Record<string, unknown>;
    const status = String(latest['status'] ?? '');
    return status === 'succeeded' || status === 'failed';
  }, timeoutMs, `job ${jobId}`);
  return latest;
}

async function sendWebhook(
  base: string,
  delivery: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const raw = JSON.stringify(payload);
  const signature = `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')}`;
  const response = await fetch(`${base}/webhooks/github`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-github-delivery': delivery,
      'x-github-event': event,
      'x-hub-signature-256': signature,
    },
    body: raw,
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

test('cutover rehearsal: SQLite -> PostgreSQL -> PG-backed backend -> operations -> restart persistence', { timeout: 180_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-cutover-'));
  const workspace = join(root, 'workspace');
  const sourcePath = join(root, 'legacy-source.db');
  const dataDir = join(root, 'data');
  const databaseUrl = await createTestDatabaseUrl();
  let backend: SpawnedBackend | null = null;
  let specServer: Server | null = null;

  t.after(async () => {
    killBackend(backend);
    if (specServer) await new Promise<void>((resolveClose) => specServer?.close(() => resolveClose())).catch(() => undefined);
    await dropTestDatabase(databaseUrl).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  // Prepare an isolated local checkout used by representative sync jobs.
  await cp(DEMO_REPO, workspace, { recursive: true });
  await exec('git', ['init', '-q'], { cwd: workspace });
  await exec('git', ['config', 'user.email', 'rehearsal@example.test'], { cwd: workspace });
  await exec('git', ['config', 'user.name', 'Rehearsal'], { cwd: workspace });
  await exec('git', ['add', '-A'], { cwd: workspace });
  await exec('git', ['commit', '-qm', 'initial'], { cwd: workspace });

  // Serve provider specs locally so the rehearsal never calls the network.
  let spec = await readFile(join(DEMO_SPECS, 'old.json'), 'utf8');
  specServer = createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] !== '/spec.json') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(spec);
  });
  await new Promise<void>((resolveListen) => specServer?.listen(0, '127.0.0.1', () => resolveListen()));
  const specAddress = specServer.address();
  if (!specAddress || typeof specAddress === 'string') throw new Error('spec server did not bind');
  const specUrl = `http://127.0.0.1:${specAddress.port}/spec.json`;

  // 1. Prepare isolated SQLite fixture (never the three real source files).
  prepareFixture(sourcePath, workspace);
  const hashBefore = await hashFile(sourcePath);

  // 2. Run importer into the fresh temporary PostgreSQL destination.
  const report = await migrateSqliteToPostgres({ sourcePath, databaseUrl });
  assertValidReport(report);
  assertCredentialFree(report);
  assert.equal(report.source.openedReadOnly, true);
  assert.equal(report.source.sha256Before, hashBefore);
  assert.equal(report.source.sha256After, hashBefore);
  assert.equal(await hashFile(sourcePath), hashBefore);

  // 3. Validate imported rows, including encrypted values and cross-table state.
  const counts = await tableCounts(databaseUrl);
  assert.equal(counts.size, 20);
  for (const [table, expected] of Object.entries(EXPECTED_COUNTS)) {
    assert.equal(counts.get(table), expected, `${table} row count`);
  }
  await withClient(databaseUrl, async (client) => {
    const oauth = await client.query("SELECT oauth_token FROM users WHERE id = 'usr_1'");
    const oauthCipher = String(oauth.rows[0]?.oauth_token ?? '');
    assert.equal(decryptSecret(SECRET, oauthCipher), OAUTH_PLAINTEXT);
    assert.equal(decryptSecret('a-different-secret', oauthCipher), null, 'secret change breaks migrated OAuth tokens');

    const cred1 = await client.query("SELECT api_key FROM ai_credentials WHERE id = 'cred_1'");
    assert.equal(decryptSecret(SECRET, String(cred1.rows[0]?.api_key ?? '')), OPENAI_KEY);
    const cred2 = await client.query("SELECT api_key FROM ai_credentials WHERE id = 'cred_2'");
    assert.equal(decryptSecret(SECRET, String(cred2.rows[0]?.api_key ?? '')), ANTHROPIC_KEY);

    const session = await client.query('SELECT user_id FROM sessions WHERE id = $1', [hashToken(SESSION_TOKEN)]);
    assert.equal(session.rowCount, 1);
    assert.equal(session.rows[0]?.user_id, 'usr_1');
    const key = await client.query("SELECT key_hash, scopes::text AS scopes FROM api_keys WHERE id = 'key_1'");
    assert.equal(key.rows[0]?.key_hash, hashToken(API_KEY));
    assert.deepEqual(JSON.parse(String(key.rows[0]?.scopes ?? '[]')), ['read', 'write']);

    const installations = await client.query('SELECT id, installation_id, account_login, revoked_at FROM installations ORDER BY id');
    assert.equal(installations.rowCount, 2);
    assert.equal(installations.rows[0]?.installation_id, 42);
    assert.equal(installations.rows[0]?.revoked_at, null);
    assert.notEqual(installations.rows[1]?.revoked_at, null);

    const repo = await client.query("SELECT monitoring, agent_provider, agent_model, test_cmd, last_sync_status FROM repos WHERE id = 'repo_1'");
    assert.equal(repo.rows[0]?.monitoring, true);
    assert.equal(repo.rows[0]?.agent_provider, 'openai');
    assert.equal(repo.rows[0]?.agent_model, 'gpt-test');
    assert.equal(repo.rows[0]?.test_cmd, '');
    assert.equal(repo.rows[0]?.last_sync_status, 'ok');

    const evidence = await client.query("SELECT body FROM evidence WHERE id = 'ev_2'");
    assert.equal(evidence.rows[0]?.body, '<html><body>line one\nline two &amp; more</body></html>');
    const drift = await client.query("SELECT severity, payload::text AS payload FROM drift_events WHERE id = 'drift_1'");
    assert.equal(drift.rows[0]?.severity, 'breaking');
    assert.equal(JSON.parse(String(drift.rows[0]?.payload ?? '{}')).type, 'breaking');
    const investigation = await client.query("SELECT status, classification FROM investigations WHERE id = 'inv_1'");
    assert.equal(investigation.rows[0]?.status, 'succeeded');
    assert.equal(investigation.rows[0]?.classification, 'affected');
    const remediation = await client.query("SELECT status FROM remediations WHERE id = 'rem_1'");
    assert.equal(remediation.rows[0]?.status, 'proven');
    const pr = await client.query("SELECT status, number, url FROM pull_requests WHERE id = 'pr_1'");
    assert.equal(pr.rows[0]?.status, 'created');
    assert.equal(pr.rows[0]?.number, 7);
    assert.equal(pr.rows[0]?.url, 'https://github.com/alice/app/pull/7');
    const audit = await client.query("SELECT action, metadata::text AS metadata FROM audit_events WHERE id = 'audit_1'");
    assert.equal(audit.rows[0]?.action, 'repo.created');
    assert.equal(JSON.parse(String(audit.rows[0]?.metadata ?? '{}')).source, 'github');
    const webhook = await client.query("SELECT event FROM webhook_events WHERE delivery = 'delivery-1'");
    assert.equal(webhook.rows[0]?.event, 'installation.created');
    const aiMode = await client.query("SELECT mode FROM workspace_ai_settings WHERE user_id = 'usr_1'");
    assert.equal(aiMode.rows[0]?.mode, 'byok');
  });

  // 4. Start the real backend process against the imported database.
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = backendEnv({ port, databaseUrl, dataDir, base });
  backend = spawnBackend(env, ROOT);
  await waitForHealth(base);

  const cookie = `dl_session=${SESSION_TOKEN}`;
  const csrf = csrfFor(SECRET, hashToken(SESSION_TOKEN));
  const sessionGet = (path: string): Promise<Response> => fetch(`${base}${path}`, { headers: { cookie } });
  const sessionPost = (path: string, body: Record<string, unknown>): Promise<Response> => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { cookie, origin: base, 'content-type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify(body),
  });
  const keyGet = (path: string): Promise<Response> => fetch(`${base}${path}`, {
    headers: { authorization: `Bearer ${API_KEY}` },
  });
  const keyPost = (path: string, body: Record<string, unknown>): Promise<Response> => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // Existing session and API key auth work after migration.
  const sessionMe = await sessionGet('/api/v1/auth/me');
  assert.equal(sessionMe.status, 200);
  const sessionMeBody = await sessionMe.json() as Record<string, unknown>;
  assert.equal((sessionMeBody['user'] as Record<string, unknown>)['id'], 'usr_1');
  assert.equal(sessionMeBody['via'], 'session');
  assert.equal(sessionMeBody['csrfToken'], csrf);

  const keyMe = await keyGet('/api/v1/auth/me');
  assert.equal(keyMe.status, 200);
  const keyMeBody = await keyMe.json() as Record<string, unknown>;
  assert.equal((keyMeBody['user'] as Record<string, unknown>)['id'], 'usr_1');
  assert.equal(keyMeBody['via'], 'api-key');

  // Migrated repo, drift history, investigation, remediation, PR, AI config,
  // API keys, usage, and audit events are visible through the API.
  const reposResponse = await sessionGet('/api/v1/repos');
  assert.equal(reposResponse.status, 200);
  const reposBody = await reposResponse.json() as { repos: Array<Record<string, unknown>> };
  assert.ok(reposBody.repos.some((repo) => repo.id === 'repo_1'));
  assert.ok(reposBody.repos.some((repo) => repo.id === 'repo_retry'));

  const changesResponse = await sessionGet('/api/v1/changes');
  assert.equal(changesResponse.status, 200);
  const changesBody = await changesResponse.json() as { items: Array<Record<string, unknown>> };
  assert.ok(changesBody.items.some((item) => item.id === 'drift_1'));

  const driftDetailResponse = await sessionGet('/api/v1/changes/drift_1');
  assert.equal(driftDetailResponse.status, 200);
  const driftDetail = await driftDetailResponse.json() as Record<string, unknown>;
  const investigation = driftDetail['ai'] as Record<string, unknown>;
  const investigationDetail = investigation['investigation'] as Record<string, unknown>;
  assert.equal(investigationDetail['status'], 'succeeded');
  assert.equal(investigationDetail['classification'], 'affected');
  const remediation = driftDetail['remediation'] as Record<string, unknown>;
  assert.equal(remediation['status'], 'proven');
  const pullRequest = driftDetail['pullRequest'] as Record<string, unknown>;
  assert.equal(pullRequest['status'], 'created');
  assert.equal(pullRequest['number'], 7);

  const pullsResponse = await sessionGet('/api/v1/pulls');
  assert.equal(pullsResponse.status, 200);
  const pullsBody = await pullsResponse.json() as { pulls: Array<Record<string, unknown>> };
  assert.ok(pullsBody.pulls.some((pull) => pull.id === 'pr_1' && pull.url === 'https://github.com/alice/app/pull/7'));

  const settingsResponse = await sessionGet('/api/v1/settings');
  assert.equal(settingsResponse.status, 200);
  const settingsText = await settingsResponse.text();
  assertCredentialFree(settingsText);
  const settings = JSON.parse(settingsText) as Record<string, unknown>;
  assert.equal(settings['agentConfigured'], true);
  const ai = settings['ai'] as Record<string, unknown>;
  assert.equal(ai['mode'], 'byok');
  assert.equal(Array.isArray(ai['credentials']) ? ai['credentials'].length : -1, 2);
  const apiKeys = settings['apiKeys'];
  assert.ok(Array.isArray(apiKeys) && apiKeys.some((entry) => (entry as Record<string, unknown>)['id'] === 'key_1'));
  const aiSettingsResponse = await sessionGet('/api/ai/settings');
  assert.equal(aiSettingsResponse.status, 200);
  assertCredentialFree(await aiSettingsResponse.text());
  const auditResponse = await sessionGet('/api/ai/audit');
  assert.equal(auditResponse.status, 200);
  const auditBody = await auditResponse.json() as { events: Array<Record<string, unknown>> };
  assert.ok(auditBody.events.some((event) => event.id === 'audit_1' && event.action === 'repo.created'));

  const repoDetailResponse = await sessionGet('/api/v1/repos/repo_1');
  assert.equal(repoDetailResponse.status, 200);
  const repoDetailText = await repoDetailResponse.text();
  assertCredentialFree(repoDetailText);
  const repoDetail = JSON.parse(repoDetailText) as Record<string, unknown>;
  assert.equal((repoDetail['repo'] as Record<string, unknown>)['monitoring'], true);
  assert.equal((repoDetail['sources'] as unknown[]).length, 2);

  // Job state survives; startup recovery requeues safe sync work and marks
  // interrupted one-shot PR creation failed for manual review.
  const job1 = await (await sessionGet('/api/v1/jobs/job_1')).json() as Record<string, unknown>;
  assert.equal(job1['status'], 'succeeded');
  const job3 = await (await sessionGet('/api/v1/jobs/job_3')).json() as Record<string, unknown>;
  assert.equal(job3['status'], 'failed');
  const interruptedPr = await (await sessionGet('/api/v1/jobs/job_interrupted_pr')).json() as Record<string, unknown>;
  assert.equal(interruptedPr['status'], 'failed');
  assert.match(String(interruptedPr['error'] ?? ''), /interrupt|manual review/i);
  const recoveredJob = await waitForJob(base, { cookie }, 'job_retry');
  assert.equal(recoveredJob['status'], 'succeeded', JSON.stringify(recoveredJob));
  assert.equal(recoveredJob['attempt'], 2);
  assert.equal((recoveredJob['result'] as Record<string, unknown>)['repoId'], 'repo_retry');

  // Migrated webhook dedupe survives; new dedupe works and persists.
  const migratedDelivery = await sendWebhook(base, 'delivery-1', 'ping', {});
  assert.equal(migratedDelivery.status, 202);
  assert.equal(migratedDelivery.body['duplicate'], true);
  const firstDelivery = await sendWebhook(base, 'delivery-rehearsal-1', 'ping', {});
  assert.equal(firstDelivery.status, 202);
  assert.equal(firstDelivery.body['duplicate'], undefined);
  const repeatedDelivery = await sendWebhook(base, 'delivery-rehearsal-1', 'ping', {});
  assert.equal(repeatedDelivery.status, 202);
  assert.equal(repeatedDelivery.body['duplicate'], true);

  // Representative writes: repo settings/monitoring, local repo + source,
  // and two real sync jobs (baseline and breaking spec change).
  const monitoringResponse = await sessionPost('/api/v1/repos/repo_1/monitoring', { monitoring: '0' });
  assert.equal(monitoringResponse.status, 200);
  const settingsWrite = await keyPost('/api/v1/repos/repo_1/settings', {
    test_cmd: 'node --test',
    agent_provider: 'anthropic',
    agent_model: 'claude-rehearsal',
    agent_timeout_ms: '90000',
    max_rounds: '5',
    provider_override: '',
    agent_api_key: REPO_AGENT_KEY,
  });
  assert.equal(settingsWrite.status, 200);

  const localRepoResponse = await sessionPost('/api/v1/repos/local', { path: workspace, name: 'rehearsal-local' });
  assert.equal(localRepoResponse.status, 201);
  const localRepo = await localRepoResponse.json() as { repoId: string };
  const localRepoId = localRepo.repoId;

  const sourceResponse = await keyPost(`/api/v1/repos/${localRepoId}/sources`, {
    url: specUrl,
    provider: 'Stripe',
    kind: 'spec',
    label: 'rehearsal',
  });
  assert.equal(sourceResponse.status, 201);

  const firstSync = await sessionPost(`/api/v1/repos/${localRepoId}/sync`, {});
  assert.equal(firstSync.status, 202);
  const firstSyncJob = await firstSync.json() as { jobId: string };
  const firstSyncResult = await waitForJob(base, { cookie }, firstSyncJob.jobId);
  assert.equal(firstSyncResult['status'], 'succeeded', JSON.stringify(firstSyncResult));
  assert.equal((firstSyncResult['result'] as Record<string, unknown>)['events'], 0);

  spec = await readFile(join(DEMO_SPECS, 'new.json'), 'utf8');
  const secondSync = await keyPost(`/api/v1/repos/${localRepoId}/sync`, {});
  assert.equal(secondSync.status, 202);
  const secondSyncJob = await secondSync.json() as { jobId: string };
  const secondSyncResult = await waitForJob(base, { cookie }, secondSyncJob.jobId);
  assert.equal(secondSyncResult['status'], 'succeeded', JSON.stringify(secondSyncResult));
  assert.ok(Number((secondSyncResult['result'] as Record<string, unknown>)['events']) >= 1);
  assert.ok(Number((secondSyncResult['result'] as Record<string, unknown>)['breaking']) >= 1);

  const newChangesResponse = await sessionGet('/api/v1/changes');
  const newChangesBody = await newChangesResponse.json() as { items: Array<Record<string, unknown>> };
  const newDrift = newChangesBody.items.find((item) => item.repoId === localRepoId);
  assert.ok(newDrift, 'sync against changed spec must create a drift event');
  const newDriftId = String(newDrift.id);

  // 5. Graceful shutdown with an open SSE connection must not hang.
  const sseController = new AbortController();
  const sseResponse = await fetch(`${base}/api/v1/events`, {
    headers: { cookie },
    signal: sseController.signal,
  });
  assert.equal(sseResponse.status, 200);
  assert.match(sseResponse.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = sseResponse.body?.getReader();
  assert.ok(reader);
  const firstEvent = await reader.read();
  assert.equal(firstEvent.done, false);

  const shutdownStarted = Date.now();
  backend.child.kill('SIGTERM');
  const exit = await waitForExit(backend, 10_000);
  assert.equal(exit.code, 0, `expected graceful exit, logs: ${backend.logs()}`);
  assert.ok(Date.now() - shutdownStarted < 10_000, 'shutdown must not hang on open SSE');
  sseController.abort();
  await reader.cancel().catch(() => undefined);
  assertLogsCredentialFree(backend.logs());
  await waitFor(async () => withClient(databaseUrl, async (client) => {
    const result = await client.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1",
      ['inifore-backend'],
    );
    return Number(result.rows[0]?.n ?? 0) === 0;
  }), 5_000, 'backend pool connections to close');

  // 6. Restart against the same imported database and verify persistence.
  backend = spawnBackend(env, ROOT);
  await waitForHealth(base);

  const postRestartMe = await sessionGet('/api/v1/auth/me');
  assert.equal(postRestartMe.status, 200);
  const postRestartKeyMe = await keyGet('/api/v1/auth/me');
  assert.equal(postRestartKeyMe.status, 200);

  const persistedRepoResponse = await sessionGet('/api/v1/repos/repo_1');
  assert.equal(persistedRepoResponse.status, 200);
  const persistedRepo = await persistedRepoResponse.json() as Record<string, unknown>;
  const persistedRepoRow = persistedRepo['repo'] as Record<string, unknown>;
  assert.equal(persistedRepoRow['monitoring'], false);
  const persistedSettings = persistedRepo['settings'] as Record<string, unknown>;
  assert.equal(persistedSettings['testCmd'], 'node --test');
  assert.equal(persistedSettings['agentProvider'], 'anthropic');
  assert.equal(persistedSettings['agentModel'], 'claude-rehearsal');
  assert.equal(persistedSettings['agentTimeoutMs'], 90000);
  assert.equal(persistedSettings['maxRounds'], 5);
  assert.equal(persistedSettings['hasAgentApiKey'], true);

  const persistedLocalRepoResponse = await sessionGet(`/api/v1/repos/${localRepoId}`);
  assert.equal(persistedLocalRepoResponse.status, 200);
  const persistedLocalRepoText = await persistedLocalRepoResponse.text();
  assertCredentialFree(persistedLocalRepoText);
  const persistedLocalRepo = JSON.parse(persistedLocalRepoText) as Record<string, unknown>;
  const persistedSources = persistedLocalRepo['sources'] as Array<Record<string, unknown>>;
  assert.ok(persistedSources.some((source) => source.url === specUrl));

  const persistedNewChange = await sessionGet(`/api/v1/changes/${newDriftId}`);
  assert.equal(persistedNewChange.status, 200);
  assertCredentialFree(await persistedNewChange.text());

  const postRestartDelivery = await sendWebhook(base, 'delivery-rehearsal-1', 'ping', {});
  assert.equal(postRestartDelivery.status, 202);
  assert.equal(postRestartDelivery.body['duplicate'], true);
  const postRestartMigratedDelivery = await sendWebhook(base, 'delivery-1', 'ping', {});
  assert.equal(postRestartMigratedDelivery.status, 202);
  assert.equal(postRestartMigratedDelivery.body['duplicate'], true);

  const persistedInterrupted = await (await sessionGet('/api/v1/jobs/job_interrupted_pr')).json() as Record<string, unknown>;
  assert.equal(persistedInterrupted['status'], 'failed');
  const persistedRecovered = await (await sessionGet('/api/v1/jobs/job_retry')).json() as Record<string, unknown>;
  assert.equal(persistedRecovered['status'], 'succeeded');
  assert.equal(persistedRecovered['attempt'], 2);

  await withClient(databaseUrl, async (client) => {
    const repoRow = await client.query("SELECT monitoring, test_cmd, agent_provider, agent_model, agent_timeout_ms, max_rounds FROM repos WHERE id = 'repo_1'");
    assert.equal(repoRow.rows[0]?.monitoring, false);
    assert.equal(repoRow.rows[0]?.test_cmd, 'node --test');
    assert.equal(repoRow.rows[0]?.agent_provider, 'anthropic');
    assert.equal(repoRow.rows[0]?.agent_model, 'claude-rehearsal');
    assert.equal(repoRow.rows[0]?.agent_timeout_ms, 90000);
    assert.equal(repoRow.rows[0]?.max_rounds, 5);
    const agentKey = await client.query("SELECT value FROM repo_kv WHERE repo_id = 'repo_1' AND key = 'agent_api_key'");
    assert.equal(decryptSecret(SECRET, String(agentKey.rows[0]?.value ?? '')), REPO_AGENT_KEY);
    const newDriftRow = await client.query('SELECT repo_id, severity FROM drift_events WHERE id = $1', [newDriftId]);
    assert.equal(newDriftRow.rows[0]?.repo_id, localRepoId);
    assert.equal(newDriftRow.rows[0]?.severity, 'breaking');
    const deliveries = await client.query("SELECT delivery FROM webhook_events WHERE delivery IN ('delivery-1', 'delivery-rehearsal-1') ORDER BY delivery");
    assert.deepEqual(deliveries.rows.map((row) => row.delivery), ['delivery-1', 'delivery-rehearsal-1']);
  });

  // Final clean shutdown after restart.
  backend.child.kill('SIGTERM');
  const finalExit = await waitForExit(backend, 10_000);
  assert.equal(finalExit.code, 0, `expected clean restart shutdown, logs: ${backend.logs()}`);
  assertLogsCredentialFree(backend.logs());
  await waitFor(async () => withClient(databaseUrl, async (client) => {
    const result = await client.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1",
      ['inifore-backend'],
    );
    return Number(result.rows[0]?.n ?? 0) === 0;
  }), 5_000, 'backend pool connections to close after restart');
});

test('cutover readiness: PostgreSQL migration advisory lock serializes concurrent migrators', { timeout: 30_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const holder = new Client({ connectionString: url });
  let opened: Awaited<ReturnType<typeof openDatabase>> | null = null;
  t.after(async () => {
    if (opened) await opened.close().catch(() => undefined);
    await holder.end().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  });

  await holder.connect();
  await holder.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

  let settled = false;
  const opening = openDatabase(url).then((db) => {
    opened = db;
    settled = true;
    return db;
  });
  await delay(300);
  assert.equal(settled, false, 'migration must wait while the advisory lock is held');

  await holder.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
  const db = await opening;
  opened = db;
  assert.equal(settled, true);
  await db.ping();
});
