import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { openDatabase, type Database } from '../../be/src/backend/db.ts';
import type { OpenDatabaseOptions } from '../../be/src/backend/pg.ts';

/**
 * PostgreSQL test fixtures. Every fixture gets a unique temporary database on
 * the configured PostgreSQL server, with the real Drizzle migrations applied
 * through `openDatabase`. Tests exercise the production driver, not a mock.
 *
 * The admin URL points at the server hosting the test instance. Derive it from
 * `DATABASE_URL` (or `TEST_DATABASE_ADMIN_URL`) using the default local Docker
 * Compose credentials when unset.
 */
const BASE_URL = process.env['TEST_DATABASE_ADMIN_URL']
  ?? process.env['DATABASE_URL']
  ?? 'postgres://inifore:inifore@127.0.0.1:5432/inifore';

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function adminUrl(): string {
  return withDatabase(BASE_URL, 'postgres');
}

function databaseNameFromUrl(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function withAdmin<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Creates a fresh empty database and returns its connection URL. */
export async function createTestDatabaseUrl(): Promise<string> {
  const name = `inifore_test_${randomBytes(6).toString('hex')}`;
  await withAdmin(async (client) => {
    await client.query(`CREATE DATABASE ${quoteIdentifier(name)}`);
  });
  return withDatabase(BASE_URL, name);
}

/** Drops a temporary database, terminating any still-open connections. */
export async function dropTestDatabase(url: string): Promise<void> {
  const name = databaseNameFromUrl(url);
  if (!name.startsWith('inifore_test_')) {
    throw new Error(`refusing to drop non-test database: ${name}`);
  }
  await withAdmin(async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`);
  });
}

/**
 * Opens a fresh migrated database whose `close()` also drops the database.
 * Use `createTestDatabaseUrl` when a spawned backend process needs the URL
 * directly and you want to control its lifetime manually.
 */
export interface InstrumentDatabaseOptions {
  onSql?: (sql: string) => void;
  failWhen?: (sql: string) => boolean;
}

/**
 * Wraps a Database in place (including transaction clients) to observe SQL and
 * inject persistence failures at the database boundary. Returns a restore fn.
 */
export function instrumentDatabase(db: Database, options: InstrumentDatabaseOptions): () => void {
  const originals = new Map<Database, Pick<Database, 'query' | 'get' | 'all' | 'run' | 'transaction'>>();

  const wrap = (target: Database): void => {
    if (originals.has(target)) return;
    const original = {
      query: target.query.bind(target),
      get: target.get.bind(target),
      all: target.all.bind(target),
      run: target.run.bind(target),
      transaction: target.transaction.bind(target),
    };
    originals.set(target, original);
    const guard = (sql: string): void => {
      options.onSql?.(sql);
      if (options.failWhen?.(sql)) throw new Error('injected persistence failure');
    };
    target.query = async (sql, params) => {
      guard(sql);
      return original.query(sql, params);
    };
    target.get = async (sql, params) => {
      guard(sql);
      return original.get(sql, params);
    };
    target.all = async (sql, params) => {
      guard(sql);
      return original.all(sql, params);
    };
    target.run = async (sql, params) => {
      guard(sql);
      return original.run(sql, params);
    };
    target.transaction = async (fn) => original.transaction(async (tx) => {
      wrap(tx);
      return fn(tx);
    });
  };

  wrap(db);
  return () => {
    for (const [target, original] of originals) {
      target.query = original.query;
      target.get = original.get;
      target.all = original.all;
      target.run = original.run;
      target.transaction = original.transaction;
    }
    originals.clear();
  };
}

export async function openTestDatabase(options: OpenDatabaseOptions = {}): Promise<Database> {
  const url = await createTestDatabaseUrl();
  let base: Database;
  try {
    base = await openDatabase(url, options);
  } catch (error) {
    await dropTestDatabase(url).catch(() => undefined);
    throw error;
  }
  let closed = false;
  return {
    ...base,
    async close() {
      if (closed) return;
      closed = true;
      await base.close();
      await dropTestDatabase(url);
    },
  };
}
