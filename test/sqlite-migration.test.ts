import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import {
  migrateSqliteToPostgres,
  type MigrationReport,
} from '../scripts/migration/sqliteToPostgres.ts';
import { openDatabase } from '../be/src/backend/db.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';
import {
  ALL_SOURCE_TABLES,
  LIVE_LEGACY_OMITTED_TABLES,
  createSourceFixture,
} from './helpers/sqlite-source-fixture.ts';

const PROJECT_ROOT = resolve(import.meta.dirname, '..');

const EXPECTED_REPRESENTATIVE_COUNTS: Record<string, number> = {
  users: 2,
  sessions: 2,
  installations: 2,
  repos: 2,
  repo_sources: 2,
  repo_kv: 2,
  evidence: 2,
  drift_events: 2,
  investigations: 2,
  remediations: 2,
  pull_requests: 2,
  jobs: 3,
  user_settings: 1,
  webhook_events: 2,
  remediation_events: 2,
  ai_credentials: 2,
  workspace_ai_settings: 1,
  ai_usage: 2,
  api_keys: 1,
  audit_events: 1,
};

const SECRET_MARKERS = [
  'sess_secret_session_key',
  'ciphertext-do-not-print',
  'sha256-hash-value-sensitive',
  'encrypted-oauth-token-sensitive',
  'another-ciphertext',
];

function makeTempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'inifore-migration-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function makeTestDestination(t: TestContext): Promise<string> {
  const url = await createTestDatabaseUrl();
  t.after(async () => {
    await dropTestDatabase(url);
  });
  return url;
}

function sourcePath(dir: string, name = 'source.db'): string {
  return join(dir, name);
}

function assertAllValidationsPassed(report: MigrationReport): void {
  assert.ok(report.validation.length > 0, 'expected validation checks in report');
  for (const check of report.validation) {
    assert.equal(check.passed, true, `${check.name} failed: ${check.detail}`);
  }
}

function assertCredentialFree(report: MigrationReport): void {
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('postgres://'), false);
  assert.equal(serialized.includes('postgresql://'), false);
  assert.equal(serialized.includes('inifore:inifore'), false);
  for (const marker of SECRET_MARKERS) {
    assert.equal(serialized.includes(marker), false, `report leaked marker ${marker}`);
  }
}

function errorCodes(report: MigrationReport): string[] {
  return report.errors.map((issue) => issue.code);
}

function validationCheck(report: MigrationReport, name: string) {
  const check = report.validation.find((entry) => entry.name === name);
  assert.ok(check, `expected validation check ${name}`);
  return check;
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function destinationRowCounts(url: string): Promise<Map<string, number>> {
  const db = await openDatabase(url, { migrations: false });
  try {
    const tableRows = await db.all(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const counts = new Map<string, number>();
    for (const row of tableRows) {
      const name = typeof row['table_name'] === 'string' ? row['table_name'] : '';
      if (name.length === 0) continue;
      const countRow = await db.get(`SELECT count(*)::bigint AS n FROM ${quoteIdent(name)}`);
      counts.set(name, Number(countRow?.['n'] ?? 0));
    }
    return counts;
  } finally {
    await db.close();
  }
}

async function assertDestinationEmpty(url: string): Promise<void> {
  const counts = await destinationRowCounts(url);
  const nonEmpty = [...counts.entries()].filter(([, count]) => count > 0);
  assert.deepEqual(nonEmpty, [], `expected empty destination, found rows: ${nonEmpty.map(([name, count]) => `${name}=${count}`).join(', ')}`);
}

function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isMigrationReport(value: unknown): value is MigrationReport {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof Reflect.get(value, 'success') !== 'boolean') return false;
  if (typeof Reflect.get(value, 'startedAt') !== 'string') return false;
  if (typeof Reflect.get(value, 'finishedAt') !== 'string') return false;
  const source: unknown = Reflect.get(value, 'source');
  const destination: unknown = Reflect.get(value, 'destination');
  if (typeof source !== 'object' || source === null) return false;
  if (typeof destination !== 'object' || destination === null) return false;
  return (
    Array.isArray(Reflect.get(value, 'tables')) &&
    Array.isArray(Reflect.get(value, 'validation')) &&
    Array.isArray(Reflect.get(value, 'errors')) &&
    Array.isArray(Reflect.get(value, 'warnings'))
  );
}

function readReport(path: string): MigrationReport {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  assert.ok(isMigrationReport(parsed), `not a migration report: ${path}`);
  return parsed;
}

function mutateSource(path: string, sql: string): void {
  const db = new DatabaseSync(path);
  try {
    // Deliberately allow malformed/orphaned fixture rows for failure-path tests.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(sql);
  } finally {
    db.close();
  }
}

function createCustomSource(path: string, statements: readonly string[]): string {
  const db = new DatabaseSync(path);
  try {
    for (const statement of statements) db.exec(statement);
  } finally {
    db.close();
  }
  return path;
}

test('migrates an empty full-schema SQLite source and a zero-table source', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);

  const emptyPath = sourcePath(dir, 'empty.db');
  createSourceFixture(emptyPath, { empty: true });
  const emptyReport = await migrateSqliteToPostgres({ sourcePath: emptyPath, databaseUrl: url });
  assert.equal(emptyReport.success, true, JSON.stringify(emptyReport.errors));
  assert.equal(emptyReport.source.tableCount, ALL_SOURCE_TABLES.length);
  assert.equal(emptyReport.source.rowCount, 0);
  assert.equal(emptyReport.tables.length, 20);
  for (const table of emptyReport.tables) {
    assert.equal(table.status, 'migrated', table.table);
    assert.equal(table.sourceRows, 0, table.table);
    assert.equal(table.rowsMigrated, 0, table.table);
  }
  assertAllValidationsPassed(emptyReport);
  assert.deepEqual(emptyReport.errors, []);
  assert.deepEqual(emptyReport.warnings, []);
  assertCredentialFree(emptyReport);
  await assertDestinationEmpty(url);

  const zeroTablePath = sourcePath(dir, 'zero-tables.db');
  createCustomSource(zeroTablePath, []);
  const zeroReport = await migrateSqliteToPostgres({ sourcePath: zeroTablePath, databaseUrl: url });
  assert.equal(zeroReport.success, true, JSON.stringify(zeroReport.errors));
  assert.equal(zeroReport.source.tableCount, 0);
  assert.equal(zeroReport.source.rowCount, 0);
  assert.equal(zeroReport.tables.length, 20);
  for (const table of zeroReport.tables) {
    assert.equal(table.status, 'not_applicable', table.table);
    assert.equal(table.sourceRows, null, table.table);
    assert.equal(table.rowsMigrated, 0, table.table);
  }
  assertAllValidationsPassed(zeroReport);
  await assertDestinationEmpty(url);
});

test('migrates representative data across all tables with exact conversions', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);

  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, true, JSON.stringify(report.errors));
  assert.equal(report.source.openedReadOnly, true);
  assert.equal(report.source.sha256Before, report.source.sha256After);
  assert.equal(report.source.rowCount, 37);
  assert.equal(report.destination.nonEmptyTables.length, 0);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.excludedColumns, []);
  assertAllValidationsPassed(report);
  assertCredentialFree(report);

  const serializedDestination = JSON.stringify(report.destination);
  assert.equal(serializedDestination.includes('inifore:inifore'), false);
  assert.equal(serializedDestination.includes('postgres://'), false);
  assert.equal(report.destination.host, '127.0.0.1');
  assert.equal(report.destination.database, decodeURIComponent(new URL(url).pathname.replace(/^\//, '')));

  const tableByName = new Map(report.tables.map((table) => [table.table, table]));
  assert.equal(tableByName.size, 20);
  for (const [table, count] of Object.entries(EXPECTED_REPRESENTATIVE_COUNTS)) {
    const entry = tableByName.get(table);
    assert.ok(entry, `missing table report ${table}`);
    assert.equal(entry.status, 'migrated', table);
    assert.equal(entry.sourceRows, count, table);
    assert.equal(entry.rowsMigrated, count, table);
    assert.equal(entry.reason, undefined, table);
  }

  const db = await openDatabase(url, { migrations: false });
  try {
    const users = await db.all('SELECT id, name, email, created_at FROM users ORDER BY id');
    const userById = new Map(users.map((row) => [String(row['id']), row]));
    assert.equal(userById.get('usr_1')?.['name'], '');
    assert.equal(userById.get('usr_1')?.['email'], null);
    assert.equal(userById.get('usr_1')?.['created_at'], '2026-01-02T01:04:05.678Z');
    assert.equal(userById.get('usr_2')?.['name'], null);
    assert.equal(userById.get('usr_2')?.['email'], '');
    assert.equal(userById.get('usr_2')?.['created_at'], '2026-01-01T00:00:00.000Z');

    const sessions = await db.all('SELECT id, created_at, expires_at FROM sessions');
    const sessionById = new Map(sessions.map((row) => [String(row['id']), row]));
    assert.equal(sessionById.get('sess_second_key')?.['created_at'], '2026-01-04T04:30:00.000Z');
    assert.equal(sessionById.get('sess_second_key')?.['expires_at'], '2026-02-04T04:30:00.000Z');

    const installations = await db.all('SELECT id, installation_id, revoked_at FROM installations ORDER BY id');
    const installationById = new Map(installations.map((row) => [String(row['id']), row]));
    assert.equal(installationById.get('ins_1')?.['installation_id'], 42);
    assert.equal(installationById.get('ins_2')?.['installation_id'], 2_147_483_647);
    assert.equal(installationById.get('ins_1')?.['revoked_at'], null);
    assert.equal(installationById.get('ins_2')?.['revoked_at'], '2026-01-03T00:00:00.000Z');

    const repos = await db.all('SELECT id, monitoring, test_cmd, last_synced_at FROM repos ORDER BY id');
    const repoById = new Map(repos.map((row) => [String(row['id']), row]));
    assert.equal(repoById.get('repo_1')?.['monitoring'], true);
    assert.equal(repoById.get('repo_2')?.['monitoring'], false);
    assert.equal(repoById.get('repo_1')?.['test_cmd'], '');
    assert.equal(repoById.get('repo_2')?.['test_cmd'], null);
    assert.equal(repoById.get('repo_1')?.['last_synced_at'], '2026-01-05T12:00:00.123Z');

    const driftRows = await db.all('SELECT id, payload, detected_at FROM drift_events ORDER BY id');
    const driftById = new Map(driftRows.map((row) => [String(row['id']), row]));
    const drift2Payload: unknown = JSON.parse(String(driftById.get('drift_2')?.['payload']));
    assert.deepEqual(drift2Payload, { note: 'unicode ✓', nested: { a: null, b: [1, 2, 3] } });
    assert.equal(driftById.get('drift_2')?.['detected_at'], '2026-01-03T07:00:00.000Z');

    const usageCosts = await db.all(
      'SELECT id, estimated_cost_usd::text AS cost FROM ai_usage ORDER BY id',
    );
    const costById = new Map(usageCosts.map((row) => [String(row['id']), String(row['cost'])]));
    assert.equal(costById.get('usage_1'), '12.500000');
    assert.equal(costById.get('usage_2'), '0.000000');

    const kvRows = await db.all('SELECT key, value FROM repo_kv');
    const kvByKey = new Map(kvRows.map((row) => [String(row['key']), String(row['value'])]));
    assert.equal(kvByKey.get('empty-value'), '');
    assert.deepEqual(JSON.parse(kvByKey.get('baseline') ?? ''), { version: 1, items: ['a', 'b'] });

    const evidenceRows = await db.all('SELECT id, body FROM evidence ORDER BY id');
    const evidenceById = new Map(evidenceRows.map((row) => [String(row['id']), row]));
    assert.equal(
      evidenceById.get('ev_2')?.['body'],
      '<html><body>line one\nline two &amp; more</body></html>',
    );

    const webhookRows = await db.all('SELECT id, action FROM webhook_events ORDER BY id');
    const webhookById = new Map(webhookRows.map((row) => [String(row['id']), row]));
    assert.equal(webhookById.get('wh_1')?.['action'], null);
    assert.equal(webhookById.get('wh_2')?.['action'], 'synchronize');

    const remediationEvents = await db.all(
      'SELECT id, exit_code, file_paths, metadata FROM remediation_events ORDER BY id',
    );
    const eventById = new Map(remediationEvents.map((row) => [String(row['id']), row]));
    assert.equal(eventById.get('remevt_1')?.['exit_code'], null);
    assert.equal(eventById.get('remevt_2')?.['exit_code'], 0);
    assert.deepEqual(JSON.parse(String(eventById.get('remevt_2')?.['file_paths'])), ['src/a.ts']);
    assert.deepEqual(JSON.parse(String(eventById.get('remevt_2')?.['metadata'])), { ok: true });

    const keys = await db.all('SELECT id, scopes, key_hash FROM api_keys');
    assert.equal(keys.length, 1);
    assert.deepEqual(JSON.parse(String(keys[0]?.['scopes'])), ['read', 'write']);
    assert.equal(keys[0]?.['key_hash'], 'sha256-hash-value-sensitive');

    const credentials = await db.all('SELECT id, api_key FROM ai_credentials ORDER BY id');
    const credentialById = new Map(credentials.map((row) => [String(row['id']), row]));
    assert.equal(credentialById.get('cred_1')?.['api_key'], 'v1:encrypted:ciphertext-do-not-print');
    assert.equal(credentialById.get('cred_2')?.['api_key'], 'v1:encrypted:another-ciphertext');

    const pullRequests = await db.all('SELECT id, number FROM pull_requests ORDER BY id');
    const prById = new Map(pullRequests.map((row) => [String(row['id']), row]));
    assert.equal(prById.get('pr_1')?.['number'], 7);
    assert.equal(prById.get('pr_2')?.['number'], null);

    const investigationRows = await db.all('SELECT id, drift_id, repo_id, user_id FROM investigations ORDER BY id');
    const investigationById = new Map(investigationRows.map((row) => [String(row['id']), row]));
    assert.equal(investigationById.get('inv_1')?.['drift_id'], 'drift_1');
    assert.equal(investigationById.get('inv_1')?.['repo_id'], 'repo_1');
    assert.equal(investigationById.get('inv_1')?.['user_id'], 'usr_1');
  } finally {
    await db.close();
  }
});

test('reports absent destination tables as not applicable and excludes known legacy columns', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path, {
    omitTables: LIVE_LEGACY_OMITTED_TABLES,
    legacyExtras: true,
  });

  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, true, JSON.stringify(report.errors));
  assert.deepEqual(report.errors, []);
  assertAllValidationsPassed(report);
  assertCredentialFree(report);

  const tableByName = new Map(report.tables.map((table) => [table.table, table]));
  for (const omitted of LIVE_LEGACY_OMITTED_TABLES) {
    const entry = tableByName.get(omitted);
    assert.ok(entry, `missing report for omitted table ${omitted}`);
    assert.equal(entry.status, 'not_applicable', omitted);
    assert.equal(entry.sourceRows, null, omitted);
    assert.equal(entry.rowsMigrated, 0, omitted);
    assert.equal(entry.reason, 'table absent from source database', omitted);
  }
  let migratedTables = 0;
  for (const table of report.tables) {
    if (table.status === 'migrated') migratedTables += 1;
  }
  assert.equal(migratedTables, 15);
  assert.equal(report.source.rowCount, 30);

  assert.equal(report.excludedColumns.length, 2);
  const excludedByKey = new Map(
    report.excludedColumns.map((column) => [`${column.table}.${column.column}`, column]),
  );
  assert.equal(excludedByKey.get('jobs.actor')?.nonNullRows, 3);
  assert.equal(excludedByKey.get('remediations.log_path')?.nonNullRows, 0);
  assert.ok((excludedByKey.get('jobs.actor')?.reason ?? '').includes('jobs.actor'));
  assert.ok((excludedByKey.get('remediations.log_path')?.reason ?? '').includes('log_path'));

  const warningCodes = report.warnings.map((warning) => warning.code);
  assert.deepEqual(warningCodes, ['legacy_column_excluded', 'legacy_column_excluded']);
  assert.equal(report.warnings.some((warning) => warning.message.includes('3 non-null')), true);

  const db = await openDatabase(url, { migrations: false });
  try {
    const credentialCount = await db.get('SELECT count(*)::bigint AS n FROM ai_credentials');
    assert.equal(Number(credentialCount?.['n']), 0);
    const jobCount = await db.get('SELECT count(*)::bigint AS n FROM jobs');
    assert.equal(Number(jobCount?.['n']), 3);
  } finally {
    await db.close();
  }
});

test('rejects numeric precision loss and preserves exact numeric bounds', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);
  mutateSource(
    path,
    `UPDATE ai_usage SET estimated_cost_usd = 0.1234567 WHERE id = 'usage_1';
     UPDATE ai_usage SET estimated_cost_usd = 100000000 WHERE id = 'usage_2';`,
  );

  const rejected = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(rejected.success, false);
  assert.equal(rejected.errors.length, 2);
  for (const issue of rejected.errors) {
    assert.equal(issue.code, 'numeric_precision_loss');
    assert.equal(issue.table, 'ai_usage');
    assert.equal(issue.column, 'estimated_cost_usd');
  }
  assert.equal(validationCheck(rejected, 'source_conversion').passed, false);
  assert.equal(
    rejected.validation.some((check) => check.name === 'numeric_precision'),
    false,
  );
  await assertDestinationEmpty(url);

  mutateSource(
    path,
    `UPDATE ai_usage SET estimated_cost_usd = 99999999.999999 WHERE id = 'usage_1';
     UPDATE ai_usage SET estimated_cost_usd = 0.000001 WHERE id = 'usage_2';`,
  );
  const accepted = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(accepted.success, true, JSON.stringify(accepted.errors));
  assertAllValidationsPassed(accepted);

  const db = await openDatabase(url, { migrations: false });
  try {
    const rows = await db.all('SELECT id, estimated_cost_usd::text AS cost FROM ai_usage ORDER BY id');
    const byId = new Map(rows.map((row) => [String(row['id']), String(row['cost'])]));
    assert.equal(byId.get('usage_1'), '99999999.999999');
    assert.equal(byId.get('usage_2'), '0.000001');
  } finally {
    await db.close();
  }
});

test('rejects malformed source values without echoing raw values or secrets', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const jsonMarker = 'SECRET_JSON_MARKER_DO_NOT_ECHO';

  const cases: Array<{
    name: string;
    sql: string;
    expectedCode: string;
    column: string;
    marker?: string;
  }> = [
    {
      name: 'invalid-timestamp.db',
      sql: "UPDATE sessions SET expires_at = 'not-a-timestamp' WHERE id = 'sess_secret_session_key'",
      expectedCode: 'invalid_timestamp',
      column: 'expires_at',
    },
    {
      name: 'invalid-boolean.db',
      sql: "UPDATE repos SET monitoring = 2 WHERE id = 'repo_1'",
      expectedCode: 'invalid_boolean',
      column: 'monitoring',
    },
    {
      name: 'invalid-integer.db',
      sql: "UPDATE installations SET installation_id = 2147483648 WHERE id = 'ins_1'",
      expectedCode: 'invalid_integer',
      column: 'installation_id',
    },
    {
      name: 'invalid-json.db',
      sql: `UPDATE drift_events SET payload = '{"broken": "${jsonMarker}"' WHERE id = 'drift_1'`,
      expectedCode: 'invalid_json',
      column: 'payload',
      marker: jsonMarker,
    },
  ];

  for (const malformed of cases) {
    const path = sourcePath(dir, malformed.name);
    createSourceFixture(path);
    mutateSource(path, malformed.sql);
    const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
    assert.equal(report.success, false, malformed.name);
    const issue = report.errors.find((entry) => entry.code === malformed.expectedCode);
    assert.ok(issue, `${malformed.name}: expected ${malformed.expectedCode}, got ${errorCodes(report).join(', ')}`);
    assert.equal(issue.column, malformed.column, malformed.name);
    assert.equal(validationCheck(report, 'source_conversion').passed, false, malformed.name);
    assert.equal(report.source.sha256Before, report.source.sha256After, malformed.name);
    assert.equal(JSON.stringify(report).includes(jsonMarker), false, malformed.name);
    assert.equal(JSON.stringify(report).includes('sess_secret_session_key'), false, malformed.name);
    if (malformed.expectedCode === 'invalid_timestamp') {
      assert.equal(issue.key, 'redacted');
    }
    if (malformed.expectedCode === 'invalid_json') {
      assert.ok(issue.message.includes('expected valid JSON text'));
    }
    await assertDestinationEmpty(url);
  }
});

test('rejects NULL in a NOT NULL column and duplicate source primary keys', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);

  const nullPath = createCustomSource(sourcePath(dir, 'null-login.db'), [
    `CREATE TABLE users (
       id TEXT, login TEXT, name TEXT, email TEXT, avatar_url TEXT,
       github_id TEXT, oauth_token TEXT, created_at TEXT
     )`,
    `INSERT INTO users VALUES ('usr_null', NULL, NULL, NULL, NULL, NULL, NULL, '2026-01-02T00:00:00Z')`,
  ]);
  const nullReport = await migrateSqliteToPostgres({ sourcePath: nullPath, databaseUrl: url });
  assert.equal(nullReport.success, false);
  const nullIssue = nullReport.errors.find((entry) => entry.code === 'null_in_not_null_column');
  assert.ok(nullIssue);
  assert.equal(nullIssue.table, 'users');
  assert.equal(nullIssue.column, 'login');
  assert.equal(validationCheck(nullReport, 'source_conversion').passed, false);
  await assertDestinationEmpty(url);

  const duplicatePath = createCustomSource(sourcePath(dir, 'duplicate-pk.db'), [
    `CREATE TABLE users (
       id TEXT, login TEXT, name TEXT, email TEXT, avatar_url TEXT,
       github_id TEXT, oauth_token TEXT, created_at TEXT
     )`,
    `INSERT INTO users VALUES ('usr_dup', 'one', NULL, NULL, NULL, NULL, NULL, '2026-01-02T00:00:00Z')`,
    `INSERT INTO users VALUES ('usr_dup', 'two', NULL, NULL, NULL, NULL, NULL, '2026-01-02T00:00:00Z')`,
  ]);
  const duplicateReport = await migrateSqliteToPostgres({
    sourcePath: duplicatePath,
    databaseUrl: url,
  });
  assert.equal(duplicateReport.success, false);
  const duplicateIssue = duplicateReport.errors.find(
    (entry) => entry.code === 'duplicate_source_primary_key',
  );
  assert.ok(duplicateIssue);
  assert.equal(duplicateIssue.table, 'users');
  assert.equal(validationCheck(duplicateReport, 'source_conversion').passed, false);
  await assertDestinationEmpty(url);
});

test('refuses a non-empty destination and leaves existing records unchanged', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const setup = await openDatabase(url);
  try {
    await setup.run(
      `INSERT INTO users (id, login, name, email, avatar_url, github_id, oauth_token, created_at)
       VALUES ('existing_1', 'existing-one', NULL, NULL, NULL, NULL, NULL, '2026-01-01T00:00:00Z'),
              ('existing_2', 'existing-two', '', NULL, NULL, NULL, NULL, '2026-01-01T00:00:01Z')`,
    );
    await setup.run(
      `INSERT INTO webhook_events (id, delivery, event, action, received_at)
       VALUES ('wh_existing', 'delivery-existing', 'ping', NULL, '2026-01-01T00:00:00Z')`,
    );
  } finally {
    await setup.close();
  }

  const path = sourcePath(dir);
  createSourceFixture(path);
  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, false);
  assert.equal(validationCheck(report, 'destination_empty_preflight').passed, false);
  assert.deepEqual(report.destination.nonEmptyTables, [
    { table: 'users', rows: 2 },
    { table: 'webhook_events', rows: 1 },
  ]);
  const notEmptyIssues = report.errors.filter((issue) => issue.code === 'destination_not_empty');
  assert.equal(notEmptyIssues.length, 2);
  assert.deepEqual(
    notEmptyIssues.map((issue) => issue.table).sort(),
    ['users', 'webhook_events'],
  );

  for (const table of report.tables) {
    assert.notEqual(table.status, 'migrated', table.table);
    assert.equal(table.rowsMigrated, 0, table.table);
  }

  const counts = await destinationRowCounts(url);
  assert.equal(counts.get('users'), 2);
  assert.equal(counts.get('webhook_events'), 1);
  let total = 0;
  for (const [name, count] of counts) {
    if (name !== 'users' && name !== 'webhook_events') assert.equal(count, 0, name);
    total += count;
  }
  assert.equal(total, 3);

  const db = await openDatabase(url, { migrations: false });
  try {
    const users = await db.all('SELECT id FROM users ORDER BY id');
    assert.deepEqual(users.map((row) => row['id']), ['existing_1', 'existing_2']);
    const webhooks = await db.all('SELECT id FROM webhook_events');
    assert.deepEqual(webhooks.map((row) => row['id']), ['wh_existing']);
  } finally {
    await db.close();
  }
});

test('rolls back earlier inserts when a later foreign key insert fails', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);
  mutateSource(path, "UPDATE drift_events SET repo_id = 'repo_missing' WHERE id = 'drift_1'");

  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, false);
  assert.equal(errorCodes(report).includes('destination_foreign_key_violation'), true, JSON.stringify(report.errors));
  const issue = report.errors.find((entry) => entry.code === 'destination_foreign_key_violation');
  assert.equal(issue?.table, 'drift_events');
  assert.equal(issue?.pgCode, '23503');
  assert.equal(
    report.warnings.some((warning) => warning.code === 'source_foreign_key_check'),
    true,
  );
  for (const table of report.tables) {
    assert.notEqual(table.status, 'migrated', table.table);
    assert.equal(table.rowsMigrated, 0, table.table);
  }
  await assertDestinationEmpty(url);
});

test('rejects schema mismatches and missing destination schema', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);

  const extraColumnPath = sourcePath(dir, 'extra-column.db');
  createSourceFixture(extraColumnPath, { empty: true });
  mutateSource(extraColumnPath, 'ALTER TABLE users ADD COLUMN legacy_extra TEXT');
  const extraReport = await migrateSqliteToPostgres({ sourcePath: extraColumnPath, databaseUrl: url });
  assert.equal(extraReport.success, false);
  const extraIssue = extraReport.errors.find((entry) => entry.code === 'unknown_source_column');
  assert.ok(extraIssue);
  assert.equal(extraIssue.table, 'users');
  assert.equal(extraIssue.column, 'legacy_extra');
  assert.equal(
    extraReport.tables.find((table) => table.table === 'users')?.reason,
    'source schema does not match destination schema',
  );
  assert.equal(validationCheck(extraReport, 'source_schema').passed, false);
  await assertDestinationEmpty(url);

  const missingColumnPath = createCustomSource(sourcePath(dir, 'missing-column.db'), [
    `CREATE TABLE users (
       id TEXT PRIMARY KEY, login TEXT NOT NULL, name TEXT, email TEXT,
       github_id TEXT, oauth_token TEXT, created_at TEXT NOT NULL
     )`,
  ]);
  const missingReport = await migrateSqliteToPostgres({
    sourcePath: missingColumnPath,
    databaseUrl: url,
  });
  assert.equal(missingReport.success, false);
  const missingIssue = missingReport.errors.find((entry) => entry.code === 'missing_source_column');
  assert.ok(missingIssue);
  assert.equal(missingIssue.table, 'users');
  assert.equal(missingIssue.column, 'avatar_url');
  await assertDestinationEmpty(url);

  const roguePath = sourcePath(dir, 'rogue-table.db');
  createSourceFixture(roguePath, { empty: true });
  mutateSource(
    roguePath,
    `CREATE TABLE rogue_table (id TEXT PRIMARY KEY, value TEXT NOT NULL);
     INSERT INTO rogue_table VALUES ('r1', 'v1');`,
  );
  const rogueReport = await migrateSqliteToPostgres({ sourcePath: roguePath, databaseUrl: url });
  assert.equal(rogueReport.success, false);
  const rogueIssue = rogueReport.errors.find((entry) => entry.code === 'unknown_source_table');
  assert.ok(rogueIssue);
  assert.equal(rogueIssue.table, 'rogue_table');
  const rogueTableReport = rogueReport.tables.find((table) => table.table === 'rogue_table');
  assert.equal(rogueTableReport?.status, 'not_migrated');
  assert.equal(rogueTableReport?.sourceRows, 1);
  assert.equal(rogueTableReport?.rowsMigrated, 0);
  await assertDestinationEmpty(url);

  const unmigratedUrl = await makeTestDestination(t);
  const unmigratedSource = sourcePath(dir, 'unmigrated-source.db');
  createSourceFixture(unmigratedSource, { empty: true });
  const unmigratedReport = await migrateSqliteToPostgres({
    sourcePath: unmigratedSource,
    databaseUrl: unmigratedUrl,
    migrations: false,
  });
  assert.equal(unmigratedReport.success, false);
  assert.equal(errorCodes(unmigratedReport).includes('destination_schema_missing'), true);
  assert.equal(unmigratedReport.destination.tableCount, 0);
  assert.deepEqual(unmigratedReport.tables, []);
});

test('rejects failure, allows retry after fixing source, and blocks a second import', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);
  mutateSource(path, "UPDATE ai_usage SET estimated_cost_usd = 0.1234567 WHERE id = 'usage_1'");

  const failed = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(failed.success, false);
  assert.equal(errorCodes(failed).includes('numeric_precision_loss'), true);
  await assertDestinationEmpty(url);

  mutateSource(path, "UPDATE ai_usage SET estimated_cost_usd = 12.345678 WHERE id = 'usage_1'");
  const succeeded = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(succeeded.success, true, JSON.stringify(succeeded.errors));
  assertAllValidationsPassed(succeeded);
  const afterSuccess = await destinationRowCounts(url);
  let totalRows = 0;
  for (const [name, expected] of Object.entries(EXPECTED_REPRESENTATIVE_COUNTS)) {
    assert.equal(afterSuccess.get(name), expected, name);
    totalRows += expected;
  }
  assert.equal(totalRows, 37);

  const secondAttempt = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(secondAttempt.success, false);
  assert.equal(secondAttempt.destination.nonEmptyTables.length, 20);
  assert.equal(errorCodes(secondAttempt).includes('destination_not_empty'), true);
  assert.equal(validationCheck(secondAttempt, 'destination_empty_preflight').passed, false);

  const afterSecondAttempt = await destinationRowCounts(url);
  assert.deepEqual([...afterSecondAttempt.entries()], [...afterSuccess.entries()]);
  assert.equal(afterSecondAttempt.get('users'), 2);
});

test('inspects and advances sequences safely without resetting ahead or unowned sequences', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const setup = await openDatabase(url);
  try {
    await setup.run('CREATE TABLE seq_probe (id integer PRIMARY KEY, label text NOT NULL)');
    await setup.run('CREATE SEQUENCE seq_probe_id_seq OWNED BY seq_probe.id');
    await setup.run("ALTER TABLE seq_probe ALTER COLUMN id SET DEFAULT nextval('seq_probe_id_seq')");
    await setup.run('CREATE TABLE seq_ahead (id integer PRIMARY KEY, label text NOT NULL)');
    await setup.run('CREATE SEQUENCE seq_ahead_id_seq OWNED BY seq_ahead.id');
    await setup.run("ALTER TABLE seq_ahead ALTER COLUMN id SET DEFAULT nextval('seq_ahead_id_seq')");
    await setup.run("SELECT setval('seq_ahead_id_seq', 100, true)");
    await setup.run('CREATE SEQUENCE orphan_seq');
  } finally {
    await setup.close();
  }

  const path = createCustomSource(sourcePath(dir, 'sequences.db'), [
    `CREATE TABLE seq_probe (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`,
    `INSERT INTO seq_probe (id, label) VALUES (5, 'five'), (10, 'ten')`,
    `CREATE TABLE seq_ahead (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`,
    `INSERT INTO seq_ahead (id, label) VALUES (1, 'one'), (10, 'ten')`,
  ]);

  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, true, JSON.stringify(report.errors));
  assertAllValidationsPassed(report);

  const sequenceByName = new Map(report.sequences.map((sequence) => [sequence.name, sequence]));
  const probe = sequenceByName.get('seq_probe_id_seq');
  assert.equal(probe?.table, 'seq_probe');
  assert.equal(probe?.column, 'id');
  assert.equal(probe?.beforeLastValue, '1');
  assert.equal(probe?.beforeIsCalled, false);
  assert.equal(probe?.afterLastValue, '10');
  assert.equal(probe?.afterIsCalled, true);
  assert.equal(probe?.advanced, true);

  const ahead = sequenceByName.get('seq_ahead_id_seq');
  assert.equal(ahead?.beforeLastValue, '100');
  assert.equal(ahead?.beforeIsCalled, true);
  assert.equal(ahead?.afterLastValue, '100');
  assert.equal(ahead?.afterIsCalled, true);
  assert.equal(ahead?.advanced, false);
  assert.ok((ahead?.reason ?? '').includes('at or ahead'));

  const orphan = sequenceByName.get('orphan_seq');
  assert.equal(orphan?.table, null);
  assert.equal(orphan?.advanced, false);
  assert.equal(orphan?.beforeLastValue, orphan?.afterLastValue);
  assert.equal(
    report.warnings.some((warning) => warning.code === 'unowned_sequence_inspected'),
    true,
  );

  const db = await openDatabase(url, { migrations: false });
  try {
    const probeNext = await db.get("SELECT nextval('seq_probe_id_seq') AS n");
    assert.equal(String(probeNext?.['n']), '11');
    const aheadNext = await db.get("SELECT nextval('seq_ahead_id_seq') AS n");
    assert.equal(String(aheadNext?.['n']), '101');
    const rows = await db.all('SELECT id, label FROM seq_probe ORDER BY id');
    assert.deepEqual(rows.map((row) => row['id']), [5, 10]);
  } finally {
    await db.close();
  }
});

test('opens a rollback-journal SQLite source read-only without sidecars or modifications', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);
  chmodSync(path, 0o444);
  chmodSync(dir, 0o555);
  try {
    const hashBefore = hashFile(path);
    const statBefore = statSync(path);
    const entriesBefore = readdirSync(dir).sort();
    assert.deepEqual(entriesBefore, ['source.db']);

    const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
    assert.equal(report.success, true, JSON.stringify(report.errors));
    assert.equal(report.source.openedReadOnly, true);
    assert.equal(report.source.sha256Before, hashBefore);
    assert.equal(report.source.sha256After, hashBefore);
    assertAllValidationsPassed(report);

    assert.equal(hashFile(path), hashBefore);
    const statAfter = statSync(path);
    assert.equal(statAfter.size, statBefore.size);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs);
    assert.deepEqual(readdirSync(dir).sort(), ['source.db']);
  } finally {
    chmodSync(dir, 0o755);
    chmodSync(path, 0o644);
  }
});

test('CLI reports success, writes a credential-free report, and exits non-zero on conflicts', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const path = sourcePath(dir);
  createSourceFixture(path);
  const reportPath = join(dir, 'reports', 'migration-report.json');

  const runCli = (args: readonly string[]) =>
    spawnSync(process.execPath, ['scripts/migrate-sqlite-to-postgres.ts', ...args], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      timeout: 60_000,
    });

  const run1 = runCli(['--source', path, '--database-url', url, '--report', reportPath]);
  assert.equal(run1.status, 0, `${run1.stdout}\n${run1.stderr}`);
  assert.ok(run1.stdout.includes('Migration SUCCEEDED'));
  assert.equal(run1.stdout.includes('inifore:inifore'), false);
  assert.equal(run1.stdout.includes('postgres://'), false);
  for (const marker of SECRET_MARKERS) {
    assert.equal(run1.stdout.includes(marker), false, `stdout leaked ${marker}`);
  }

  const written = readReport(reportPath);
  assert.equal(written.success, true);
  assert.equal(written.source.rowCount, 37);
  assertAllValidationsPassed(written);
  assertCredentialFree(written);
  assert.equal(written.destination.database, decodeURIComponent(new URL(url).pathname.replace(/^\//, '')));
  for (const marker of SECRET_MARKERS) {
    assert.equal(readFileSync(reportPath, 'utf8').includes(marker), false);
  }

  const run2 = runCli(['--source', path, '--database-url', url, '--report', reportPath]);
  assert.equal(run2.status, 1);
  assert.ok(run2.stdout.includes('Migration FAILED'));
  const conflictReport = readReport(reportPath);
  assert.equal(conflictReport.success, false);
  assert.equal(errorCodes(conflictReport).includes('destination_not_empty'), true);
  assert.equal(conflictReport.destination.nonEmptyTables.length, 20);

  const missingPath = sourcePath(dir, 'does-not-exist.db');
  const missingReportPath = join(dir, 'reports', 'missing-report.json');
  const run3 = runCli([
    '--source',
    missingPath,
    '--database-url',
    url,
    '--report',
    missingReportPath,
  ]);
  assert.equal(run3.status, 1);
  const missingReport = readReport(missingReportPath);
  assert.equal(missingReport.success, false);
  assert.equal(errorCodes(missingReport).includes('source_not_found'), true);

  const run4 = runCli(['--database-url', url]);
  assert.equal(run4.status, 1);
  assert.ok(run4.stderr.includes('--source is required'));

  const run5 = runCli(['--help']);
  assert.equal(run5.status, 0);
  assert.ok(run5.stdout.includes('Usage:'));
});

test('rolls back and reports failure when validation detects a destination value mismatch', async (t) => {
  const dir = makeTempDir(t);
  const url = await makeTestDestination(t);
  const setup = await openDatabase(url);
  try {
    await setup.run('CREATE TABLE tamper_probe (id text PRIMARY KEY, value text NOT NULL)');
    await setup.run(
      `CREATE FUNCTION tamper_value() RETURNS trigger AS $$
       BEGIN
         NEW.value := NEW.value || '-tampered';
         RETURN NEW;
       END;
       $$ LANGUAGE plpgsql`,
    );
    await setup.run(
      `CREATE TRIGGER tamper_probe_trigger
       BEFORE INSERT ON tamper_probe
       FOR EACH ROW EXECUTE FUNCTION tamper_value()`,
    );
  } finally {
    await setup.close();
  }

  const path = createCustomSource(sourcePath(dir, 'tamper.db'), [
    'CREATE TABLE tamper_probe (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    "INSERT INTO tamper_probe (id, value) VALUES ('p1', 'original')",
  ]);
  const report = await migrateSqliteToPostgres({ sourcePath: path, databaseUrl: url });
  assert.equal(report.success, false);
  const mismatch = report.errors.find((entry) => entry.code === 'row_value_mismatch');
  assert.ok(mismatch);
  assert.equal(mismatch.table, 'tamper_probe');
  assert.equal(mismatch.column, 'value');
  assert.equal(validationCheck(report, 'text_preservation').passed, false);
  assert.equal(report.tables.find((table) => table.table === 'tamper_probe')?.status, 'not_migrated');
  assert.equal(report.tables.find((table) => table.table === 'tamper_probe')?.rowsMigrated, 0);
  await assertDestinationEmpty(url);
});
