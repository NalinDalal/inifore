import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import {
  createServer as createHttpServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { Client } from 'pg';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';
import { openDatabase } from '../be/src/backend/db.ts';
import { enqueueJob } from '../be/src/backend/jobs.ts';
import {
  classifyError,
  createOpsLogger,
  errorFields,
  isDatabaseAvailabilityError,
  redactText,
  type OpsLogEntry,
} from '../be/src/backend/opsLog.ts';
import { MIGRATION_LOCK_KEY } from '../be/src/backend/pg.ts';
import { evaluateHealth } from '../be/src/backend/routes/context.ts';
import { createTestDatabaseUrl, dropTestDatabase, openTestDatabase } from './helpers/postgres.ts';

const exec = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '..');
const SECRET = 'phase2b4-hardening-secret-value';
const WEBHOOK_SECRET = 'phase2b4-webhook-secret';

const SECRET_MARKERS = [
  SECRET,
  'inifore:inifore',
];

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, ms);
    timer.unref?.();
  });
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch {
      // Retry until the deadline.
    }
    await delay(50);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const { port } = address;
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return port;
}

async function listenEphemeral(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ server: Server; base: string }> {
  const server = createHttpServer(handler);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return { server, base: `http://127.0.0.1:${address.port}` };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
}

function parseLogLines(logs: string): OpsLogEntry[] {
  const entries: OpsLogEntry[] = [];
  for (const line of logs.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      entries.push(JSON.parse(trimmed) as OpsLogEntry);
    } catch {
      // Partially flushed line; ignore.
    }
  }
  return entries;
}

function assertLogsCredentialFree(logs: string): void {
  assert.equal(logs.includes('postgres://'), false, 'logs leaked a database URL');
  assert.equal(logs.includes('postgresql://'), false, 'logs leaked a database URL');
  for (const marker of SECRET_MARKERS) {
    assert.equal(logs.includes(marker), false, `logs leaked ${marker}`);
  }
}

interface ExitResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

interface SpawnedBackend {
  child: ChildProcess;
  exit: Promise<ExitResult>;
  logs: () => string;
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
  }, 30_000, 'backend health');
}

interface HealthProbe {
  status: number;
  body: Record<string, unknown>;
}

async function fetchHealth(base: string): Promise<HealthProbe> {
  const response = await fetch(`${base}/api/v1/healthz`);
  const body = await response.json() as Record<string, unknown>;
  return { status: response.status, body };
}

function backendEnv(input: {
  port: number;
  databaseUrl: string;
  dataDir: string;
  base: string;
  overrides?: NodeJS.ProcessEnv;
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
    ...input.overrides,
  };
}

const ADMIN_BASE = process.env['TEST_DATABASE_ADMIN_URL']
  ?? process.env['DATABASE_URL']
  ?? 'postgres://inifore:inifore@127.0.0.1:5432/inifore';

function databaseNameFromUrl(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

function adminUrlFor(database: string): string {
  const parsed = new URL(ADMIN_BASE);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function withAdmin<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: adminUrlFor('postgres') });
  // A dropped test database can FATAL a fixture connection mid-query; these
  // throwaway clients must not surface that as an unhandled 'error' event.
  client.on('error', () => { /* fixture client */ });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Recreates a dropped test database under the same name. */
async function recreateDatabase(name: string): Promise<void> {
  const quoted = `"${name.replaceAll('"', '""')}"`;
  await withAdmin(async (client) => {
    await client.query(`CREATE DATABASE ${quoted}`);
  });
}

async function backendConnectionsTo(databaseName: string): Promise<number> {
  return withAdmin(async (client) => {
    const result = await client.query(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND application_name = $2',
      [databaseName, 'inifore-backend'],
    );
    return Number(result.rows[0]?.['n'] ?? 0);
  });
}

// ---------------------------------------------------------------------------
// In-process: health contract and the shutdown gate
// ---------------------------------------------------------------------------

test('health contract distinguishes ready, schema-missing, unavailable, and shutting down', { timeout: 60_000 }, async (t) => {
  const db = await openTestDatabase();
  t.after(async () => { await db.close().catch(() => undefined); });

  // Ready: PostgreSQL reachable and schema present.
  const ready = await evaluateHealth(db);
  assert.equal(ready.status, 200);
  assert.equal(ready.body['ok'], true);
  assert.equal(ready.body['service'], 'inifore-backend');
  assert.equal(ready.body['apiVersion'], 1);
  assert.equal(ready.body['database'], 'ok');
  assert.equal(ready.body['schema'], 'ok');
  assert.equal(ready.body['ready'], true);
  assert.equal(ready.body['status'], 'ready');
  assert.equal(ready.body['reason'], 'ready');
  const pool = ready.body['pool'] as Record<string, unknown>;
  assert.equal(typeof pool['total'], 'number');
  assert.equal(typeof pool['idle'], 'number');
  assert.equal(typeof pool['waiting'], 'number');

  // Schema missing: the database exists but migrations have not run.
  const url = await createTestDatabaseUrl();
  t.after(async () => { await dropTestDatabase(url).catch(() => undefined); });
  const unmigrated = await openDatabase(url, { migrations: false });
  const missing = await evaluateHealth(unmigrated);
  assert.equal(missing.status, 503);
  assert.equal(missing.body['ok'], false);
  assert.equal(missing.body['database'], 'ok');
  assert.equal(missing.body['schema'], 'missing');
  assert.equal(missing.body['ready'], false);
  assert.equal(missing.body['status'], 'not_ready');
  assert.equal(missing.body['error'], 'database schema not ready');
  await unmigrated.close();

  // Unavailable: pool closed (an outage reports the same shape).
  const unavailable = await evaluateHealth(unmigrated);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body['ok'], false);
  assert.equal(unavailable.body['database'], 'unavailable');
  assert.equal(unavailable.body['schema'], 'unknown');
  assert.equal(unavailable.body['status'], 'unavailable');
  assert.equal(unavailable.body['reason'], 'closed');
  assert.equal(unavailable.body['error'], 'database unavailable');

  // Shutting down: answered without probing the (closed) database at all.
  const shuttingDown = await evaluateHealth(unmigrated, { shuttingDown: true });
  assert.equal(shuttingDown.status, 503);
  assert.equal(shuttingDown.body['ok'], false);
  assert.equal(shuttingDown.body['ready'], false);
  assert.equal(shuttingDown.body['status'], 'shutting_down');
  assert.equal(shuttingDown.body['error'], 'shutting down');
  assert.equal(shuttingDown.readiness, null);

  await dropTestDatabase(url);

  // The gate: while draining, health endpoints report the drain and every
  // other request is refused with 503 instead of starting new work.
  const config = loadConfig({
    DRIFTLOCK_SECRET: SECRET,
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
  });
  const { server, base } = await listenEphemeral(createBackendHandler({
    db,
    config,
    isShuttingDown: () => true,
  }));
  t.after(async () => { await closeServer(server).catch(() => undefined); });

  const health = await fetchHealth(base);
  assert.equal(health.status, 503);
  assert.equal(health.body['status'], 'shutting_down');
  assert.equal(health.body['ready'], false);

  const legacy = await fetch(`${base}/healthz`);
  assert.equal(legacy.status, 503);
  const legacyBody = await legacy.json() as Record<string, unknown>;
  assert.equal(legacyBody['status'], 'shutting_down');
  assert.equal(typeof legacyBody['githubApp'], 'boolean');
  assert.equal(typeof legacyBody['agent'], 'boolean');

  const gated = await fetch(`${base}/api/v1/repos`);
  assert.equal(gated.status, 503);
  assert.deepEqual(await gated.json(), { error: 'shutting down', status: 'shutting_down' });
});

// ---------------------------------------------------------------------------
// In-process: pool exhaustion, statement timeout, migration lock, transactions
// ---------------------------------------------------------------------------

test('pool exhaustion is bounded, reported, and fully recovered', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-pool', sink: (entry) => { entries.push(entry); } });
  const db = await openDatabase(url, {
    max: 1,
    connectTimeoutMs: 400,
    healthQueryTimeoutMs: 300,
    log,
  });
  t.after(async () => {
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  });

  // Hold the only connection in an open transaction.
  let releaseHold: (() => void) | undefined;
  const hold = new Promise<void>((resolveHold) => { releaseHold = resolveHold; });
  const held = db.transaction(async (tx) => {
    await tx.query('SELECT 1');
    await hold;
  });
  await waitFor(async () => db.stats().total >= 1 && db.stats().idle === 0, 5_000, 'held connection');

  // The readiness probe must answer within its own bound instead of queueing
  // behind the exhausted pool.
  const probeStarted = Date.now();
  const readiness = await db.checkReadiness();
  const probeElapsed = Date.now() - probeStarted;
  assert.ok(probeElapsed < 2_000, `readiness probe took ${probeElapsed}ms`);
  assert.equal(readiness.ready, false);
  assert.ok(
    readiness.reason === 'timeout' || readiness.reason === 'pool_exhausted',
    `unexpected readiness reason: ${readiness.reason}`,
  );

  // An ordinary query also fails within the connection timeout — no
  // indefinite wait for a free client.
  const queryStarted = Date.now();
  await assert.rejects(db.query('SELECT 1'), /timeout exceeded when trying to connect/);
  const queryElapsed = Date.now() - queryStarted;
  assert.ok(queryElapsed < 3_000, `exhausted query took ${queryElapsed}ms`);
  assert.ok(entries.some((entry) => entry.event === 'pool_exhausted'), 'pool exhaustion must be logged');

  // Release: the queued waiters resolve, the client returns to the pool, and
  // both readiness and queries work again (nothing leaked).
  releaseHold?.();
  await held;
  await waitFor(async () => db.stats().waiting === 0, 3_000, 'pool queue drained');
  const recovered = await db.checkReadiness();
  assert.equal(recovered.ready, true);
  assert.equal(recovered.reason, 'ready');
  const row = await db.get('SELECT 1 AS ok');
  assert.equal(row?.['ok'], 1);
  const stats = db.stats();
  assert.ok(stats.total <= 1, `pool grew past max: ${stats.total}`);
  assert.equal(stats.waiting, 0);
});

test('statement timeouts are bounded and the client returns to the pool', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-statement', sink: (entry) => { entries.push(entry); } });
  const db = await openDatabase(url, {
    max: 2,
    statementTimeoutMs: 250,
    queryTimeoutMs: 2_000,
    log,
  });
  t.after(async () => {
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  });

  const started = Date.now();
  await assert.rejects(db.query('SELECT pg_sleep(2)'), (error: unknown) => {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message : String(error);
    return code === '57014' || message.includes('statement timeout');
  });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1_500, `statement timeout took ${elapsed}ms`);
  assert.ok(entries.some((entry) => entry.event === 'statement_timeout'), 'statement timeout must be logged');

  // The same pool serves normal queries immediately afterwards.
  const row = await db.get('SELECT 1 AS ok');
  assert.equal(row?.['ok'], 1);
  const readiness = await db.checkReadiness();
  assert.equal(readiness.ready, true);
});

test('migration advisory lock timeout fails fast and recovers after release', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-migration', sink: (entry) => { entries.push(entry); } });

  const holder = new Client({ connectionString: url });
  holder.on('error', () => { /* fixture client; the assertions own the outcome */ });
  await holder.connect();
  t.after(async () => { await holder.end().catch(() => undefined); });
  await holder.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

  const started = Date.now();
  await assert.rejects(
    openDatabase(url, { migrationLockTimeoutMs: 500, log }),
    /migration lock timeout after 500ms/,
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 3_000, `migration lock wait took ${elapsed}ms`);
  assert.ok(entries.some((entry) => entry.event === 'migration_lock_timeout'), 'lock timeout must be logged');
  // openDatabase closes its own pool on failure; nothing is left behind.
  assert.ok(entries.some((entry) => entry.event === 'database_open_failed'));

  // Release the lock: a fresh open applies the migrations normally.
  await holder.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
  const db = await openDatabase(url, { log });
  t.after(async () => {
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  });
  const readiness = await db.checkReadiness();
  assert.equal(readiness.ready, true);
  assert.ok(entries.some((entry) => entry.event === 'migrations_applied'));
});

test('transaction rollback failures preserve the original error', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-tx', sink: (entry) => { entries.push(entry); } });
  const db = await openDatabase(url, { log });

  // A fixture client has no pool protecting it: dropping the database with
  // FORCE delivers a FATAL to every connection, so swallow it here instead of
  // letting an unhandled 'error' event escape into the test runner.
  const admin = new Client({ connectionString: url });
  admin.on('error', () => { /* fixture client; the assertions own the outcome */ });
  await admin.connect();
  // One ordered teardown: raw client first, then the pool, then the database.
  t.after(async () => {
    await admin.end().catch(() => undefined);
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  });

  // Kills the transaction's backend and waits until a query on it fails, so
  // the connection is provably dead before the body throws.
  async function killAndWait(tx: typeof db): Promise<void> {
    const pidRow = await tx.get('SELECT pg_backend_pid() AS pid');
    assert.ok(pidRow);
    const terminated = await admin.query('SELECT pg_terminate_backend($1) AS ok', [Number(pidRow['pid'])]);
    assert.equal(terminated.rows[0]?.['ok'], true, 'backend must be terminable');
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        await tx.query('SELECT 1');
      } catch {
        return;
      }
      await delay(20);
    }
    throw new Error('transaction backend did not terminate');
  }

  // Outer transaction: the body's error must survive a failed ROLLBACK.
  const outerError = await db.transaction(async (tx) => {
    await killAndWait(tx);
    throw new Error('outer original failure');
  }).catch((error: unknown) => error);
  assert.ok(outerError instanceof Error);
  assert.equal(outerError.message, 'outer original failure', 'rollback failure must not replace the original error');
  const outerRollback = entries.find((entry) => entry.event === 'transaction_rollback_failed' && entry['stage'] === 'body');
  assert.ok(outerRollback, 'a failed outer rollback must be logged');

  // Nested transaction: both the savepoint rollback and the outer rollback
  // fail, yet the inner body's error is what surfaces.
  const nestedError = await db.transaction(async (tx) => tx.transaction(async (inner) => {
    await killAndWait(inner);
    throw new Error('nested original failure');
  })).catch((error: unknown) => error);
  assert.ok(nestedError instanceof Error);
  assert.equal(nestedError.message, 'nested original failure');
  const savepointRollback = entries.find(
    (entry) => entry.event === 'transaction_rollback_failed' && entry['stage'] === 'savepoint',
  );
  assert.ok(savepointRollback, 'a failed savepoint rollback must be logged');
  assert.equal(savepointRollback?.['originalErrorMessage'], 'nested original failure');
});

// ---------------------------------------------------------------------------
// In-process: API error mapping, log redaction, deployment defaults
// ---------------------------------------------------------------------------

test('a database outage mid-request maps to 503 with a structured log line', { timeout: 60_000 }, async (t) => {
  const db = await openTestDatabase();
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-api', sink: (entry) => { entries.push(entry); } });
  const config = loadConfig({
    DRIFTLOCK_SECRET: SECRET,
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
  });
  const { server, base } = await listenEphemeral(createBackendHandler({ db, config, log }));
  t.after(async () => {
    await closeServer(server).catch(() => undefined);
    await db.close().catch(() => undefined);
  });

  const postWebhook = async (delivery: string): Promise<Response> => {
    const raw = JSON.stringify({ action: 'noop' });
    const signature = `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')}`;
    return await fetch(`${base}/webhooks/github`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(raw)),
        'x-hub-signature-256': signature,
        'x-github-delivery': delivery,
        'x-github-event': 'ping',
      },
      body: raw,
    });
  };

  // Sanity: the route works while the database is healthy.
  const healthy = await postWebhook('delivery-healthy');
  assert.equal(healthy.status, 202);

  // Close the pool underneath the server: the same request must become a
  // retryable 503 (never a generic 500, never a hang).
  await db.close();
  const outageStarted = Date.now();
  const outage = await postWebhook('delivery-outage');
  assert.ok(Date.now() - outageStarted < 5_000, 'outage response must be bounded');
  assert.equal(outage.status, 503);
  assert.deepEqual(await outage.json(), { error: 'database unavailable' });

  const failure = entries.find((entry) => entry.event === 'request_failed');
  assert.ok(failure, 'the failed request must be logged');
  assert.equal(failure?.['errorCategory'], 'pool_closed');
  assert.equal(failure?.['path'], '/webhooks/github');
  const serialized = JSON.stringify(entries);
  assert.equal(serialized.includes('postgres://'), false);
  assert.equal(serialized.includes(SECRET), false);
});

test('operational logs are structured, redacted, and credential-free', () => {
  const entries: OpsLogEntry[] = [];
  const log = createOpsLogger({ component: 'test-ops', sink: (entry) => { entries.push(entry); } });

  log.warn('db_down', 'cannot reach postgres://inifore:supersecret@db.example:5432/app?sslmode=require', {
    url: 'postgresql://inifore:supersecret@db.example:5432/app',
    note: 'password=supersecret token=abc123def456',
    error: new Error('connect failed for postgres://inifore:supersecret@db.example:5432/app'),
    attempts: 3,
    fatal: false,
  });
  log.info('auth', 'authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload', {});

  assert.equal(entries.length, 2);
  const [warn, info] = entries;
  assert.equal(warn?.['level'], 'warn');
  assert.equal(warn?.['component'], 'test-ops');
  assert.equal(warn?.['event'], 'db_down');
  assert.equal(info?.['level'], 'info');

  const serialized = JSON.stringify(entries);
  assert.equal(serialized.includes('supersecret'), false, 'log leaked a password');
  assert.equal(serialized.includes('postgres://'), false, 'log leaked a database URL');
  assert.equal(serialized.includes('postgresql://'), false, 'log leaked a database URL');
  assert.equal(serialized.includes('eyJhbGciOi'), false, 'log leaked a bearer token');
  assert.equal(serialized.includes('abc123def456'), false, 'log leaked a token value');
  assert.equal(warn?.['attempts'], 3, 'structured fields survive redaction');
  assert.equal(warn?.['fatal'], false);

  // Error fields carry classification only — no SQL, parameters, or stacks.
  const fields = errorFields(new Error('boom'));
  assert.deepEqual(Object.keys(fields).sort(), ['errorCategory', 'errorMessage', 'errorName']);
  assert.equal('stack' in fields, false);

  // Classification drives the 503-vs-500 mapping.
  assert.equal(classifyError(Object.assign(new Error('timeout exceeded when trying to connect'), { code: 'ETIMEDOUT' })), 'pool_exhausted');
  assert.equal(classifyError(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })), 'statement_timeout');
  assert.equal(classifyError(Object.assign(new Error('database "x" does not exist'), { code: '3D000' })), 'database_missing');
  assert.equal(isDatabaseAvailabilityError(new Error('connect ECONNREFUSED 127.0.0.1:5432')), true);
  assert.equal(isDatabaseAvailabilityError(new Error('duplicate key value violates unique constraint "users_login_unique"')), false);

  // Every message is redacted and bounded.
  assert.equal(redactText('postgres://user:pass@host:5432/db'), '[redacted-database-url]');
  assert.ok(redactText('x'.repeat(600)).length <= 503);
  for (const entry of entries) assert.doesNotThrow(() => JSON.stringify(entry));
});

test('deployment defaults are hardened in compose and env documentation', async () => {
  const compose = await readFile(join(ROOT, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /restart: unless-stopped/, 'postgres must restart automatically');
  assert.match(compose, /127\.0\.0\.1:\$\{POSTGRES_PORT:-5432\}:5432/, 'postgres must bind loopback by default');
  assert.doesNotMatch(compose, /"0\.0\.0\.0:\$\{POSTGRES_PORT/, 'postgres must not be published on all interfaces');
  assert.match(compose, /pg_isready/, 'compose needs a container healthcheck');
  assert.match(compose, /start_period/, 'the healthcheck needs a startup grace period');

  const envExample = await readFile(join(ROOT, '.env.example'), 'utf8');
  for (const key of [
    'DATABASE_URL=',
    'DATABASE_POOL_MAX',
    'DATABASE_CONNECT_TIMEOUT_MS',
    'DATABASE_STATEMENT_TIMEOUT_MS',
    'DATABASE_IDLE_TIMEOUT_MS',
    'INIFORE_SHUTDOWN_TIMEOUT_MS',
  ]) {
    assert.ok(envExample.includes(key), `.env.example must document ${key}`);
  }
});

// ---------------------------------------------------------------------------
// Subprocess: outage semantics, graceful shutdown, failure modes
// ---------------------------------------------------------------------------

test('backend reports a database outage, distinguishes a missing schema, and recovers without restart', { timeout: 120_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const databaseName = databaseNameFromUrl(url);
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-outage-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = backendEnv({ port, databaseUrl: url, dataDir, base });

  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    killBackend(backend);
    await rm(dataDir, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  backend = spawnBackend(env, ROOT);
  await waitForHealth(base);

  // Ready: the full contract is visible over HTTP.
  const initial = await fetchHealth(base);
  assert.equal(initial.status, 200);
  assert.equal(initial.body['status'], 'ready');
  assertLogsCredentialFree(backend.logs());

  // Outage: the database disappears under the running backend. The backend
  // must report it (503), not crash and not pretend to be healthy.
  await dropTestDatabase(url);
  let outageProbe: HealthProbe | null = null;
  await waitFor(async () => {
    const probe = await fetchHealth(base);
    if (probe.status === 503 && probe.body['database'] === 'unavailable') {
      outageProbe = probe;
      return true;
    }
    return false;
  }, 20_000, 'unavailable health response');
  assert.ok(outageProbe);
  assert.equal(outageProbe?.body['ok'], false);
  assert.equal(outageProbe?.body['status'], 'unavailable');
  assert.equal(outageProbe?.body['error'], 'database unavailable');
  assert.equal(outageProbe?.body['reason'], 'database_unavailable');
  assert.equal(outageProbe?.body['ready'], false);
  assert.equal(backend.child.exitCode, null, 'the backend must survive a database outage');

  // Empty database: reachable but not migrated — a distinct 503, so an
  // operator can tell "database down" from "migrations pending".
  await recreateDatabase(databaseName);
  let schemaProbe: HealthProbe | null = null;
  await waitFor(async () => {
    const probe = await fetchHealth(base);
    if (probe.status === 503 && probe.body['schema'] === 'missing') {
      schemaProbe = probe;
      return true;
    }
    return false;
  }, 20_000, 'schema-missing health response');
  assert.ok(schemaProbe);
  assert.equal(schemaProbe?.body['database'], 'ok');
  assert.equal(schemaProbe?.body['status'], 'not_ready');
  assert.equal(schemaProbe?.body['error'], 'database schema not ready');

  // Recovery: apply the migrations from this process; the already-running
  // backend becomes ready again with no restart.
  const migrate = await openDatabase(url);
  await migrate.close();
  await waitFor(async () => {
    const probe = await fetchHealth(base);
    return probe.status === 200 && probe.body['status'] === 'ready';
  }, 20_000, 'readiness after recovery');
  assert.equal(backend.child.exitCode, null, 'the backend must not restart itself');

  // Clean shutdown: exit 0, no leaked server-side connections, no secrets.
  backend.child.kill('SIGTERM');
  const exit = await waitForExit(backend, 20_000);
  assert.equal(exit.code, 0, `expected clean exit, logs: ${backend.logs()}`);
  const entries = parseLogLines(backend.logs());
  assert.ok(entries.some((entry) => entry.event === 'shutdown_started'));
  const complete = entries.find((entry) => entry.event === 'shutdown_complete');
  assert.ok(complete, 'shutdown must be logged');
  assert.equal(complete?.['exitCode'], 0);
  assert.ok(!entries.some((entry) => entry.event === 'shutdown_timeout'), 'clean shutdown must not hit the budget');
  assertLogsCredentialFree(backend.logs());
  await waitFor(async () => (await backendConnectionsTo(databaseName)) === 0, 10_000, 'backend pool connections to close');
});

test('shutdown drains an in-flight job, ends open streams, ignores repeat signals, and exits 0', { timeout: 90_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const databaseName = databaseNameFromUrl(url);
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-shutdown-'));
  const workspace = await mkdtemp(join(tmpdir(), 'inifore-workspace-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const agentCmd = '/bin/sh -c "sleep 6"';
  const env = backendEnv({
    port,
    databaseUrl: url,
    dataDir,
    base,
    overrides: { INIFORE_AGENT_CMD: agentCmd, DRIFTLOCK_AGENT_CMD: agentCmd },
  });

  const seedDb = await openDatabase(url);
  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    killBackend(backend);
    await seedDb.close().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  // Seed the account, a local repository checkout, a well-formed drift event,
  // and an API key for the SSE stream.
  const now = new Date().toISOString();
  await seedDb.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'u1', now]);
  await seedDb.run(
    `INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
     VALUES ('r1', 'u1', 'local', 'local', 'hardening', 'local/hardening', $1, 'main', FALSE, $2)`,
    [workspace, now],
  );
  const payload = JSON.stringify({
    id: 'Stripe:spec#old..new', provider: 'Stripe', sourceId: 'Stripe:spec', sourceKind: 'spec', signal: 'spec',
    detectedAt: now, status: 'new', summary: 'Stripe: 1 breaking',
    before: { snapshotId: 's1', hash: 'h1', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    after: { snapshotId: 's2', hash: 'h2', fetchedAt: now, url: 'http://127.0.0.1:9/spec.json' },
    drift: [{ source: 'Stripe:spec', kind: 'breaking', category: 'schema', path: 'GET /v1/customers/{id} 200.username', before: 'string', after: null, detail: 'response property removed' }],
    citations: [],
  });
  const impacts = JSON.stringify([{
    event: { source: 'Stripe:spec', kind: 'breaking', category: 'schema', path: 'GET /v1/customers/{id} 200.username', before: 'string', after: null, detail: 'response property removed' },
    contract: { file: 'src/api/users.ts', line: 12, source: 'property-access', provider: 'Stripe', target: 'https://api.stripe.com/v1/customers/1', snippet: 'body.username', fields: [] },
    field: { path: 'username', type: 'unknown', line: 12 }, confidence: 'exact',
  }]);
  await seedDb.run(
    `INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
     VALUES ('d1', 'r1', 'u1', 'Stripe', 'k1', 'Stripe:spec', 'spec', 'Stripe: 1 breaking', 'breaking', $1, $2, $3, $4)`,
    [now, payload, impacts, now],
  );
  const { rawKey } = await createApiKey(seedDb, { userId: 'u1', name: 'hardening', scopes: ['write'] });

  backend = spawnBackend(env, ROOT);
  await waitForHealth(base);

  // An open SSE stream must be ended by the drain, not left dangling.
  const sseResponse = await fetch(`${base}/api/v1/events`, {
    headers: { authorization: `Bearer ${rawKey}`, accept: 'text/event-stream' },
  });
  assert.equal(sseResponse.status, 200);
  const reader = sseResponse.body?.getReader();
  assert.ok(reader);
  const firstEvent = await reader.read();
  assert.equal(firstEvent.done, false);
  assert.match(Buffer.from(firstEvent.value ?? new Uint8Array()).toString('utf8'), /event: snapshot/);

  // Start a slow investigation job and wait until the worker is running it.
  const enqueued = await enqueueJob(seedDb, {
    userId: 'u1',
    type: 'investigate',
    payload: { driftId: 'd1' },
    dedupeKey: 'investigate:d1',
  });
  await waitFor(async () => {
    const row = await seedDb.get('SELECT status FROM jobs WHERE id = $1', [enqueued.id]);
    return row?.['status'] === 'running';
  }, 15_000, 'investigate job running');

  // First signal starts an idempotent shutdown; a second signal while
  // draining must be ignored, not corrupt the sequence.
  backend.child.kill('SIGTERM');
  await waitFor(async () => backend?.logs().includes('shutdown_started') === true, 10_000, 'shutdown_started');
  backend.child.kill('SIGTERM');
  await waitFor(async () => backend?.logs().includes('shutdown_signal_ignored') === true, 10_000, 'repeat signal ignored');

  const exit = await waitForExit(backend, 30_000);
  assert.equal(exit.code, 0, `expected clean exit, logs: ${backend.logs()}`);

  const logs = backend.logs();
  const entries = parseLogLines(logs);
  const complete = entries.find((entry) => entry.event === 'shutdown_complete');
  assert.ok(complete, 'shutdown must be logged');
  assert.equal(complete?.['exitCode'], 0);
  assert.ok(!entries.some((entry) => entry.event === 'shutdown_timeout'), 'clean shutdown must not hit the budget');
  const durationMs = Number(complete?.['durationMs'] ?? 0);
  assert.ok(durationMs >= 1_500, `shutdown must wait for the running job; took ${durationMs}ms`);

  // The job was in flight at SIGTERM and finished during the drain.
  const jobRow = await seedDb.get('SELECT status FROM jobs WHERE id = $1', [enqueued.id]);
  assert.ok(['succeeded', 'failed'].includes(String(jobRow?.['status'])), `job left mid-flight: ${jobRow?.['status']}`);
  const investigation = await seedDb.get('SELECT status FROM investigations WHERE drift_id = $1', ['d1']);
  assert.ok(investigation, 'the investigation must have started');
  // This fixture pool also identifies as `inifore-backend`; close it so the
  // leak check below only counts the spawned process's connections.
  await seedDb.close();

  // The SSE stream ended cleanly (done) instead of erroring on a dead socket.
  const tail = await Promise.race([
    reader.read(),
    delay(5_000).then(() => ({ done: false, value: undefined as Uint8Array | undefined })),
  ]);
  assert.equal(tail.done, true, 'the SSE stream must be ended by the drain');

  assertLogsCredentialFree(logs);
  await waitFor(async () => (await backendConnectionsTo(databaseName)) === 0, 10_000, 'backend pool connections to close');
});

test('a stuck request exhausts the shutdown budget and exits non-zero', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const databaseName = databaseNameFromUrl(url);
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-stuck-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = backendEnv({
    port,
    databaseUrl: url,
    dataDir,
    base,
    overrides: {
      INIFORE_SHUTDOWN_TIMEOUT_MS: '2000',
      DRIFTLOCK_SHUTDOWN_TIMEOUT_MS: '2000',
    },
  });

  let backend: SpawnedBackend | null = null;
  let stuck: ClientRequest | null = null;
  t.after(async () => {
    killBackend(backend);
    try { stuck?.destroy(); } catch { /* already gone */ }
    await rm(dataDir, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  backend = spawnBackend(env, ROOT);
  await waitForHealth(base);

  // A webhook request whose body never arrives keeps one response in flight.
  const raw = JSON.stringify({ action: 'stuck' });
  const signature = `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')}`;
  stuck = httpRequest({
    host: '127.0.0.1',
    port,
    path: '/webhooks/github',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // Promise far more bytes than are ever sent: readRawBody waits forever.
      'content-length': '400',
      'x-hub-signature-256': signature,
      'x-github-delivery': 'stuck-delivery',
      'x-github-event': 'ping',
    },
  });
  stuck.on('error', () => { /* the server force-closes this during shutdown */ });
  stuck.flushHeaders();
  stuck.write('{"action":"st');
  // A completed round-trip on another connection proves the server has
  // already parsed the stuck request's headers.
  await fetchHealth(base);

  backend.child.kill('SIGTERM');
  await waitFor(async () => backend?.logs().includes('shutdown_started') === true, 10_000, 'shutdown_started');

  const exit = await waitForExit(backend, 20_000);
  assert.equal(exit.code, 1, `a budget overrun must exit non-zero, logs: ${backend.logs()}`);

  const entries = parseLogLines(backend.logs());
  const timeout = entries.find((entry) => entry.event === 'shutdown_timeout');
  assert.ok(timeout, 'the overrun must be logged');
  assert.equal(timeout?.['stage'], 'http');
  const complete = entries.find((entry) => entry.event === 'shutdown_complete');
  assert.equal(complete?.['exitCode'], 1);
  assertLogsCredentialFree(backend.logs());
  await waitFor(async () => (await backendConnectionsTo(databaseName)) === 0, 10_000, 'backend pool connections to close');
});

test('startup fails fast when the listen port is already bound', { timeout: 60_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const databaseName = databaseNameFromUrl(url);
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-listen-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;

  const blocker = createNetServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    blocker.once('error', rejectListen);
    blocker.listen(port, '127.0.0.1', resolveListen);
  });

  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    killBackend(backend);
    await new Promise<void>((resolveClose) => blocker.close(() => resolveClose()));
    await rm(dataDir, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  backend = spawnBackend(backendEnv({ port, databaseUrl: url, dataDir, base }), ROOT);
  const exit = await waitForExit(backend, 30_000);
  assert.equal(exit.code, 1, `listen failure must exit non-zero, logs: ${backend.logs()}`);
  const logs = backend.logs();
  assert.ok(logs.includes('listen_failed'), 'listen failure must be logged');
  assert.ok(!logs.includes('"event":"listening"'), 'the backend must never claim to be listening');
  assertLogsCredentialFree(logs);
  await waitFor(async () => (await backendConnectionsTo(databaseName)) === 0, 10_000, 'backend pool connections to close');
});

test('backend survives a PostgreSQL container restart and recovers', { timeout: 180_000 }, async (t) => {
  try {
    await exec('docker', ['version', '--format', '{{.Server.Version}}']);
    await exec('docker', ['image', 'inspect', 'postgres:16']);
  } catch {
    t.skip('docker or the postgres:16 image is unavailable');
    return;
  }

  const container = `inifore-hardening-${randomBytes(4).toString('hex')}`;
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-docker-'));
  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    killBackend(backend);
    await rm(dataDir, { recursive: true, force: true });
    await exec('docker', ['rm', '-f', container]).catch(() => undefined);
  });

  // Pin the host port: Docker reassigns an ephemeral `-p 127.0.0.1::5432`
  // mapping when the container restarts, which would strand the backend's
  // DATABASE_URL on a port nothing listens on anymore.
  const port = await freePort();
  await exec('docker', [
    'run', '-d', '--name', container,
    '-e', 'POSTGRES_USER=inifore',
    '-e', 'POSTGRES_PASSWORD=inifore',
    '-e', 'POSTGRES_DB=inifore',
    '-p', `127.0.0.1:${port}:5432`,
    'postgres:16',
  ]);
  await waitFor(async () => {
    try {
      await exec('docker', ['exec', container, 'pg_isready', '-U', 'inifore', '-d', 'inifore']);
      return true;
    } catch {
      return false;
    }
  }, 60_000, 'postgres container ready');

  const portText = (await exec('docker', ['port', container, '5432/tcp'])).stdout.trim();
  assert.ok(portText.endsWith(`:${port}`), `the container must keep the pinned port, got: ${portText}`);
  const url = `postgres://inifore:inifore@127.0.0.1:${port}/inifore`;
  const base = `http://127.0.0.1:${await freePort()}`;

  backend = spawnBackend(backendEnv({ port: Number(base.split(':').pop()), databaseUrl: url, dataDir, base }), ROOT);
  await waitForHealth(base);

  // Stop the database under the running backend: report the outage.
  await exec('docker', ['stop', container]);
  let outageSeen = false;
  await waitFor(async () => {
    try {
      const probe = await fetchHealth(base);
      if (probe.status === 503 && probe.body['database'] === 'unavailable') {
        outageSeen = true;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, 30_000, 'unavailable health response after container stop');
  assert.equal(outageSeen, true);
  assert.equal(backend.child.exitCode, null, 'the backend must survive a database restart');

  // Start it again: the pool reconnects and readiness returns with no restart.
  await exec('docker', ['start', container]);
  await waitFor(async () => {
    try {
      await exec('docker', ['exec', container, 'pg_isready', '-U', 'inifore', '-d', 'inifore']);
      return true;
    } catch {
      return false;
    }
  }, 60_000, 'postgres container accepting connections after start');
  const portAfter = (await exec('docker', ['port', container, '5432/tcp'])).stdout.trim();
  if (!portAfter.endsWith(`:${port}`)) {
    throw new Error(`docker reassigned the published port on restart: ${portAfter} (expected :${port})`);
  }
  let lastProbe = '';
  try {
    await waitFor(async () => {
      try {
        const probe = await fetchHealth(base);
        lastProbe = `${probe.status} ${JSON.stringify(probe.body)}`;
        return probe.status === 200 && probe.body['status'] === 'ready';
      } catch (error) {
        lastProbe = `fetch failed: ${error instanceof Error ? error.message : String(error)}`;
        return false;
      }
    }, 60_000, 'readiness after container start');
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} (last probe: ${lastProbe}; backend logs: ${backend?.logs() ?? ''})`);
  }

  backend.child.kill('SIGTERM');
  const exit = await waitForExit(backend, 20_000);
  assert.equal(exit.code, 0, `expected clean exit, logs: ${backend.logs()}`);
  const entries = parseLogLines(backend.logs());
  assert.ok(entries.some((entry) => entry.event === 'shutdown_complete' && entry['exitCode'] === 0));
  assertLogsCredentialFree(backend.logs());
});
