import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';
import { openDatabase, nowIso, type Database } from '../be/src/backend/db.ts';
import { SCHEMA_TABLES } from '../be/src/backend/pg.ts';
import { evaluateHealth } from '../be/src/backend/routes/context.ts';
import {
  ROOT,
  backendEnv,
  delay,
  fetchHealth,
  killBackend,
  parseLogLines,
  reservePort,
  spawnBackend,
  waitFor,
  waitForExit,
  type HealthProbe,
  type SpawnedBackend,
} from './helpers/backend-process.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';

/**
 * Phase 2B.5 §2 — fresh PostgreSQL installation verification.
 *
 * Every case runs against a brand-new temporary database and, where the
 * question is about startup, against the real `be/src/backend/main.ts` process.
 * The three legacy SQLite files are never opened here.
 */

const MIGRATION_FILE = join(ROOT, 'be', 'drizzle', '0000_marvelous_lilandra.sql');

async function migrationStatements(): Promise<string[]> {
  const sql = await readFile(MIGRATION_FILE, 'utf8');
  return sql
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

function tableNamesFrom(statements: readonly string[]): string[] {
  return statements
    .map((statement) => /^CREATE TABLE (?:IF NOT EXISTS )?"?([a-z_]+)"?/i.exec(statement)?.[1])
    .filter((name): name is string => name !== undefined);
}

interface SchemaState {
  tables: string[];
  indexes: number;
  explicitIndexes: string[];
  foreignKeys: number;
  sequences: string[];
}

async function schemaState(db: Database): Promise<SchemaState> {
  const tables = (await db.all(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  )).map((row) => String(row['table_name']));
  const indexes = (await db.all(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`,
  )).map((row) => String(row['indexname']));
  const foreignKeys = Number((await db.get(
    `SELECT count(*)::int AS n FROM information_schema.table_constraints
     WHERE table_schema = 'public' AND constraint_type = 'FOREIGN KEY'`,
  ))?.['n']);
  const sequences = (await db.all(
    `SELECT sequence_name FROM information_schema.sequences
     WHERE sequence_schema = 'public' ORDER BY sequence_name`,
  )).map((row) => String(row['sequence_name']));
  return { tables, indexes: indexes.length, explicitIndexes: indexes, foreignKeys, sequences };
}

/**
 * Index names the migration set creates explicitly. PostgreSQL also creates
 * indexes for every PRIMARY KEY and UNIQUE constraint, so raw `pg_indexes`
 * counts are not comparable to the migration file.
 */
async function explicitIndexNames(): Promise<string[]> {
  const names: string[] = [];
  for (const statement of await migrationStatements()) {
    const match = /^CREATE (?:UNIQUE )?INDEX "([^"]+)"/i.exec(statement);
    if (match?.[1]) names.push(match[1]);
  }
  return names.sort();
}

async function assertCompleteSchema(db: Database, label: string): Promise<SchemaState> {
  const state = await schemaState(db);
  const expectedTableNames = tableNamesFrom(await migrationStatements()).sort();
  assert.deepEqual(
    state.tables,
    expectedTableNames,
    `${label}: every table from the migration set must exist`,
  );
  assert.deepEqual(
    [...SCHEMA_TABLES].sort(),
    expectedTableNames,
    `${label}: SCHEMA_TABLES must not drift from drizzle/*.sql`,
  );
  const expectedIndexes = await explicitIndexNames();
  assert.deepEqual(
    expectedIndexes.filter((name) => !state.explicitIndexes.includes(name)),
    [],
    `${label}: every explicitly created index must exist`,
  );
  assert.ok(state.foreignKeys >= 20, `${label}: foreign keys must be created (${state.foreignKeys})`);
  return state;
}

/** Waits for the first `ready` answer and proves the schema was already whole. */
async function waitUntilReady(base: string, url: string, timeoutMs = 60_000): Promise<void> {
  let firstReady: HealthProbe | null = null;
  await waitFor(async () => {
    const probe = await fetchHealth(base);
    if (probe.status === 200 && probe.body['status'] === 'ready') {
      firstReady = probe;
      return true;
    }
    return false;
  }, timeoutMs, `backend ready at ${base}`);
  const db = await openDatabase(url, { migrations: false });
  try {
    await assertCompleteSchema(db, 'at the first ready response');
  } finally {
    await db.close();
  }
  assert.equal(firstReady?.body['database'], 'ok');
  assert.equal(firstReady?.body['schema'], 'ok');
}

test('fresh install: a brand-new database is migrated before the backend serves, then authenticates requests', { timeout: 120_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const dataDir = await mkdtemp(join(tmpdir(), 'inifore-fresh-'));
  const { port, base } = await reservePort();
  let backend: SpawnedBackend | null = null;
  t.after(async () => {
    killBackend(backend);
    await rm(dataDir, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  // The destination starts genuinely empty: no tables, no migration records.
  const empty = await openDatabase(url, { migrations: false });
  try {
    const before = await schemaState(empty);
    assert.deepEqual(before.tables, [], 'the fixture database must start empty');
  } finally {
    await empty.close();
  }

  backend = spawnBackend(backendEnv({ port, databaseUrl: url, dataDir, base }));

  // Nothing may be served before migrations finish: the first attempts must be
  // refused, not answered with a half-built schema.
  let refused = 0;
  let firstResponse: HealthProbe | null = null;
  const deadline = Date.now() + 30_000;
  while (firstResponse === null && Date.now() < deadline) {
    try {
      firstResponse = await fetchHealth(base);
    } catch {
      refused += 1;
    }
    if (firstResponse === null) await delay(10);
  }
  assert.ok(firstResponse, `backend never started; logs: ${backend.logs()}`);
  assert.ok(refused > 0, 'the backend must not listen before migrations are applied');

  await waitUntilReady(base, url);

  let createdKey: { rawKey: string } | null = null;
  const verify = await openDatabase(url, { migrations: false });
  try {
    const state = await assertCompleteSchema(verify, 'fresh install');
    assert.deepEqual(state.sequences, [], 'the schema uses application-generated ids, not sequences');

    const migrations = await verify.get('SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations');
    assert.equal(Number(migrations?.['count']), 1, 'exactly one migration record must be written');

    // Defaults documented by the schema must be enforced by PostgreSQL itself.
    const defaults = await verify.all(
      `SELECT table_name, column_name, column_default, is_nullable, data_type,
              numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (
           ('repos', 'monitoring'), ('repos', 'max_rounds'), ('jobs', 'progress'),
           ('jobs', 'attempt'), ('jobs', 'max_attempts'), ('jobs', 'message'),
           ('api_keys', 'scopes'), ('audit_events', 'metadata'),
           ('investigations', 'verified_locations'), ('drift_events', 'payload'),
           ('drift_events', 'detected_at'), ('ai_usage', 'estimated_cost_usd')
         )`,
    );
    const column = (table: string, name: string): Record<string, unknown> => {
      const found = defaults.find((row) => row['table_name'] === table && row['column_name'] === name);
      assert.ok(found, `missing column ${table}.${name}`);
      return found;
    };
    // Defaults are enforced by PostgreSQL itself, not by the application.
    assert.equal(column('repos', 'monitoring')['column_default'], 'true');
    assert.equal(column('repos', 'monitoring')['data_type'], 'boolean');
    // max_rounds is an optional per-repository override: no default, nullable.
    assert.equal(column('repos', 'max_rounds')['column_default'], null);
    assert.equal(column('repos', 'max_rounds')['is_nullable'], 'YES');
    assert.equal(column('jobs', 'progress')['column_default'], '0');
    assert.equal(column('jobs', 'attempt')['column_default'], '0');
    // The column default is a floor; enqueueJob sets the real per-type budget.
    assert.equal(column('jobs', 'max_attempts')['column_default'], '2');
    assert.equal(column('jobs', 'message')['column_default'], "''::text");
    assert.equal(column('audit_events', 'metadata')['column_default'], "'{}'::jsonb");
    assert.equal(column('investigations', 'verified_locations')['column_default'], "'[]'::jsonb");
    // JSONB columns are typed jsonb; api_keys.scopes is supplied by the writer.
    assert.equal(column('api_keys', 'scopes')['data_type'], 'jsonb');
    assert.equal(column('api_keys', 'scopes')['column_default'], null);
    assert.equal(column('drift_events', 'payload')['data_type'], 'jsonb');
    assert.equal(column('drift_events', 'detected_at')['data_type'], 'timestamp with time zone');
    assert.equal(column('ai_usage', 'estimated_cost_usd')['data_type'], 'numeric');
    assert.equal(column('ai_usage', 'estimated_cost_usd')['numeric_precision'], 14);
    assert.equal(column('ai_usage', 'estimated_cost_usd')['numeric_scale'], 6);

    // Basic authenticated operations against the freshly installed database.
    await verify.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', [
      'u_fresh_install',
      'fresh-install',
      nowIso(),
    ]);
    createdKey = await createApiKey(verify, {
      userId: 'u_fresh_install',
      name: 'fresh-install',
      scopes: ['read', 'write'],
    });
  } finally {
    await verify.close();
  }
  assert.ok(createdKey, 'an API key must be created for the fresh install');

  const unauthorized = await fetch(`${base}/api/v1/dashboard`);
  assert.equal(unauthorized.status, 401, 'unauthenticated access must be refused');

  const dashboard = await fetch(`${base}/api/v1/dashboard`, {
    headers: { authorization: `Bearer ${createdKey.rawKey}` },
  });
  assert.equal(dashboard.status, 200, 'a fresh install must serve an authenticated read');
  const dashBody = await dashboard.json() as Record<string, unknown>;
  assert.ok(dashBody, 'dashboard must answer with a body');

  const changes = await fetch(`${base}/api/v1/changes`, {
    headers: { authorization: `Bearer ${createdKey.rawKey}` },
  });
  assert.equal(changes.status, 200);

  // A write path with real validation (the folder does not exist) proves the
  // API layer works end to end without needing GitHub credentials.
  const write = await fetch(`${base}/api/v1/repos/local`, {
    method: 'POST',
    headers: { authorization: `Bearer ${createdKey.rawKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ path: '/nonexistent/inifore-fresh-install', name: 'fresh-install-repo' }),
  });
  assert.equal(write.status, 400, 'a validated write must reach the handler and be refused');

  // Graceful shutdown of a freshly installed instance.
  backend.child.kill('SIGTERM');
  const exit = await waitForExit(backend, 20_000);
  assert.equal(exit.code, 0, `expected clean exit; logs: ${backend.logs()}`);
  const entries = parseLogLines(backend.logs());
  assert.ok(entries.some((entry) => entry.event === 'listening'), 'the backend must report listening');
  assert.ok(entries.some((entry) => entry.event === 'shutdown_complete'), 'the backend must shut down cleanly');
  assert.equal(entries.some((entry) => entry.event === 'migration_failed'), false);
  assert.equal(entries.some((entry) => entry.event === 'startup_failed'), false);
});

test('fresh install: a partially initialized schema is never reported ready', async (t) => {
  const url = await createTestDatabaseUrl();
  t.after(async () => { await dropTestDatabase(url).catch(() => undefined); });

  const statements = await migrationStatements();
  const tableNames = tableNamesFrom(statements);
  const usersIndex = tableNames.indexOf('users');
  assert.ok(usersIndex > 0, 'the migration set must create users before finishing');

  // Apply statements only up to and including `users`. `users` exists — the
  // entire signal the readiness probe used to look at — but the schema is
  // incomplete: two tables and every index are missing.
  const usersStatementIndex = statements.findIndex((statement) =>
    statement.toUpperCase().startsWith('CREATE TABLE "USERS"'));
  assert.ok(usersStatementIndex > 0, 'expected a CREATE TABLE "users" statement');
  const partial = statements.slice(0, usersStatementIndex + 1);

  const db = await openDatabase(url, { migrations: false });
  try {
    for (const statement of partial) await db.run(statement);
    const state = await schemaState(db);
    assert.ok(state.tables.includes('users'), 'the partial schema must contain users');
    assert.ok(
      state.tables.length < SCHEMA_TABLES.length,
      `the fixture must be partial (${state.tables.length}/${SCHEMA_TABLES.length})`,
    );
    const readiness = await db.checkReadiness();
    const expectedIndexes = await explicitIndexNames();
    assert.ok(expectedIndexes.length > 0, 'the migration set must create indexes');
    assert.deepEqual(
      expectedIndexes.filter((name) => state.explicitIndexes.includes(name)),
      [],
      'the partial schema must not contain the migration set indexes',
    );
    // Prove this fixture is the dangerous case: the legacy `users`-only probe
    // reports it ready, so only the hardened probe keeps it out of service.
    const legacyProbe = await db.get(
      "SELECT to_regclass('public.users') IS NOT NULL AS schema_ready",
    );
    assert.equal(
      legacyProbe?.['schema_ready'],
      true,
      'the fixture must satisfy the legacy users-only readiness probe',
    );
    assert.equal(readiness.ready, false, 'a partial schema must not be ready');
    assert.equal(readiness.reason, 'schema_missing');

    const health = await evaluateHealth(db);
    assert.equal(health.status, 503);
    assert.equal(health.body['schema'], 'missing');
    assert.equal(health.body['database'], 'ok');
    assert.equal(health.body['ready'], false);
    assert.equal(health.body['status'], 'not_ready');
  } finally {
    await db.close();
  }
});

test('fresh install: concurrent backend startups serialize on the migration lock and converge on one schema', { timeout: 180_000 }, async (t) => {
  const url = await createTestDatabaseUrl();
  const root = await mkdtemp(join(tmpdir(), 'inifore-concurrent-start-'));
  const ports = await Promise.all([reservePort(), reservePort(), reservePort()]);
  const backends: SpawnedBackend[] = [];
  t.after(async () => {
    for (const backend of backends) killBackend(backend);
    await rm(root, { recursive: true, force: true });
    await dropTestDatabase(url).catch(() => undefined);
  });

  // Start three backends against one untouched database at the same moment.
  for (const { port, base } of ports) {
    backends.push(spawnBackend(backendEnv({
      port,
      databaseUrl: url,
      dataDir: join(root, `data-${port}`),
      base,
    })));
  }

  for (const { base } of ports) {
    await waitUntilReady(base, url, 90_000);
  }

  const verify = await openDatabase(url, { migrations: false });
  try {
    await assertCompleteSchema(verify, 'after concurrent startup');
    const migrations = await verify.get('SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations');
    assert.equal(Number(migrations?.['count']), 1, 'three starters must leave exactly one migration record');
  } finally {
    await verify.close();
  }

  for (const backend of backends) {
    const entries = parseLogLines(backend.logs());
    assert.ok(
      entries.some((entry) => entry.event === 'migration_lock_acquired'),
      `every starter must take the migration lock; logs: ${backend.logs()}`,
    );
    assert.equal(entries.some((entry) => entry.event === 'migration_failed'), false, backend.logs());
    assert.equal(entries.some((entry) => entry.event === 'startup_failed'), false, backend.logs());
  }

  const exits = await Promise.all(backends.map((backend) => {
    backend.child.kill('SIGTERM');
    return waitForExit(backend, 30_000);
  }));
  for (const exit of exits) {
    assert.equal(exit.code, 0, 'every concurrent starter must exit cleanly');
  }
});
