import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import {
  classifyError,
  errorFields,
  postgresLog,
  type OpsLogger,
} from './opsLog.ts';

// JSON/JSONB columns are returned as their canonical JSON text so existing row
// contracts (payload/scopes/metadata are strings) stay stable across drivers.
// Callers parse them with JSON.parse, and writes pass JSON.stringify results.
types.setTypeParser(114, (value: string) => value);
types.setTypeParser(3802, (value: string) => value);

const MIGRATIONS_DIR = resolve(import.meta.dirname, '../../drizzle');
export const MIGRATION_LOCK_KEY = 727451;

/**
 * Every base table the migration set in `drizzle/` creates. Readiness requires
 * all of them: a database that was only partially initialized (an interrupted
 * or hand-run migration) must never be reported ready, even when `users`
 * exists. `to_regclass`/`pg_catalog` is used rather than `information_schema`
 * so the probe does not depend on table-level privileges. The fresh-install
 * test fails if this list drifts from `drizzle/*.sql`.
 */
export const SCHEMA_TABLES = [
  'ai_credentials',
  'ai_usage',
  'api_keys',
  'audit_events',
  'drift_events',
  'evidence',
  'installations',
  'investigations',
  'jobs',
  'pull_requests',
  'remediation_events',
  'remediations',
  'repo_kv',
  'repo_sources',
  'repos',
  'runner_credentials',
  'sessions',
  'user_settings',
  'users',
  'webhook_events',
  'workspace_ai_settings',
] as const;

const READINESS_SQL = `SELECT (
  SELECT count(*)
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relname IN (${SCHEMA_TABLES.map((table) => `'${table}'`).join(', ')})
) = ${SCHEMA_TABLES.length} AS schema_ready`;

export type DbRow = Record<string, unknown>;

export interface RunResult {
  changes: number;
}

export interface DatabasePoolStats {
  total: number;
  idle: number;
  waiting: number;
}

export interface DatabaseReadiness {
  ready: boolean;
  reachable: boolean;
  schemaReady: boolean;
  reason: 'ready' | 'schema_missing' | 'closed' | 'pool_exhausted' | 'timeout' | 'database_unavailable';
  pool: DatabasePoolStats;
}

export interface DatabaseCloseOptions {
  timeoutMs?: number;
}

export interface Database {
  /** Runs a query and returns all rows. */
  query(sql: string, params?: readonly unknown[]): Promise<DbRow[]>;
  /** Runs a query and returns the first row, or null. */
  get(sql: string, params?: readonly unknown[]): Promise<DbRow | null>;
  /** Runs a query and returns all rows. */
  all(sql: string, params?: readonly unknown[]): Promise<DbRow[]>;
  /** Runs a statement and reports how many rows it affected. */
  run(sql: string, params?: readonly unknown[]): Promise<RunResult>;
  /** Runs fn inside a transaction pinned to one pool client. */
  transaction<T>(fn: (tx: Database) => Promise<T>): Promise<T>;
  /** Readiness probe. */
  ping(): Promise<void>;
  /** Bounded PostgreSQL readiness check (connectivity + schema). */
  checkReadiness(): Promise<DatabaseReadiness>;
  /** Current pool occupancy counters. */
  stats(): DatabasePoolStats;
  /** Ends the connection pool with an optional shutdown bound. */
  close(options?: DatabaseCloseOptions): Promise<void>;
}

export interface OpenDatabaseOptions {
  max?: number;
  migrations?: boolean;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  statementTimeoutMs?: number;
  idleTransactionTimeoutMs?: number;
  queryTimeoutMs?: number;
  maxLifetimeSeconds?: number;
  migrationLockTimeoutMs?: number;
  healthQueryTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  log?: OpsLogger;
}

interface EffectivePoolConfig {
  max: number;
  connectTimeoutMs: number;
  idleTimeoutMs: number;
  statementTimeoutMs: number;
  idleTransactionTimeoutMs: number;
  queryTimeoutMs: number;
  maxLifetimeSeconds: number;
  migrationLockTimeoutMs: number;
  healthQueryTimeoutMs: number;
  shutdownTimeoutMs: number;
  migrations: boolean;
}

interface CheckoutState {
  broken: boolean;
  error: unknown;
}

interface PoolRuntime {
  pool: Pool;
  config: EffectivePoolConfig;
  log: OpsLogger;
  stats(): DatabasePoolStats;
  acquire(context: string): Promise<PoolClient>;
  acquireBounded(timeoutMs: number, context: string): Promise<PoolClient>;
  release(client: PoolClient, error?: unknown): void;
  checkoutState(client: PoolClient): CheckoutState | undefined;
  checkReadiness(): Promise<DatabaseReadiness>;
  close(options?: DatabaseCloseOptions): Promise<void>;
  isClosed(): boolean;
  assertOpen(): void;
}

function normalizeValue(value: unknown): unknown {
  return value instanceof Date ? value.toISOString() : value;
}

function normalizeRow(row: QueryResultRow): DbRow {
  const out: DbRow = {};
  for (const [key, value] of Object.entries(row)) out[key] = normalizeValue(value);
  return out;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, ms);
    timer.unref?.();
  });
}

function redactedErrorMessage(error: unknown): string {
  return typeof errorFields(error)['errorMessage'] === 'string'
    ? String(errorFields(error)['errorMessage'])
    : 'unknown error';
}

function validateOption(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function parseEnvInt(
  name: string,
  fallback: number,
  constraints: { min: number; max: number; clamp?: boolean },
  log: OpsLogger,
): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw.length === 0) return fallback;
  if (!/^\d+$/.test(raw)) {
    log.warn('config_invalid', `invalid ${name}; using default`, { setting: name, fallback });
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < constraints.min) {
    log.warn('config_invalid', `invalid ${name}; using default`, { setting: name, fallback });
    return fallback;
  }
  if (parsed > constraints.max) {
    if (constraints.clamp) {
      log.warn('config_clamped', `${name} exceeds maximum; clamping`, {
        setting: name, requested: parsed, effective: constraints.max,
      });
      return constraints.max;
    }
    log.warn('config_invalid', `invalid ${name}; using default`, { setting: name, fallback });
    return fallback;
  }
  return parsed;
}

function resolvePoolConfig(options: OpenDatabaseOptions, log: OpsLogger): EffectivePoolConfig {
  const maxFromOptions = options.max !== undefined && Number.isFinite(options.max)
    ? Math.min(100, Math.max(1, Math.trunc(options.max)))
    : undefined;
  const max = maxFromOptions ?? parseEnvInt('DATABASE_POOL_MAX', 10, { min: 1, max: 100, clamp: true }, log);
  const connectTimeoutMs = validateOption(
    options.connectTimeoutMs,
    parseEnvInt('DATABASE_CONNECT_TIMEOUT_MS', 5_000, { min: 1, max: 3_600_000 }, log),
    1,
    3_600_000,
  );
  const idleTimeoutMs = validateOption(
    options.idleTimeoutMs,
    parseEnvInt('DATABASE_IDLE_TIMEOUT_MS', 30_000, { min: 1, max: 3_600_000 }, log),
    1,
    3_600_000,
  );
  const statementTimeoutMs = validateOption(
    options.statementTimeoutMs,
    parseEnvInt('DATABASE_STATEMENT_TIMEOUT_MS', 60_000, { min: 1, max: 3_600_000 }, log),
    1,
    3_600_000,
  );
  const idleTransactionTimeoutMs = validateOption(
    options.idleTransactionTimeoutMs,
    parseEnvInt('DATABASE_IDLE_TRANSACTION_TIMEOUT_MS', 60_000, { min: 1, max: 3_600_000 }, log),
    1,
    3_600_000,
  );
  const envQueryTimeout = process.env['DATABASE_QUERY_TIMEOUT_MS']?.trim();
  const queryTimeoutDefault = statementTimeoutMs + 1_000;
  const queryTimeoutMs = validateOption(
    options.queryTimeoutMs,
    envQueryTimeout !== undefined && envQueryTimeout.length > 0
      ? parseEnvInt('DATABASE_QUERY_TIMEOUT_MS', queryTimeoutDefault, { min: 1, max: 3_600_000 }, log)
      : queryTimeoutDefault,
    1,
    3_600_000,
  );
  const maxLifetimeSeconds = validateOption(
    options.maxLifetimeSeconds,
    1_800,
    0,
    86_400,
  );
  const migrationLockTimeoutMs = validateOption(options.migrationLockTimeoutMs, 30_000, 1, 3_600_000);
  const healthQueryTimeoutMs = validateOption(options.healthQueryTimeoutMs, 2_000, 1, 120_000);
  const shutdownTimeoutMs = validateOption(options.shutdownTimeoutMs, 5_000, 1, 120_000);
  return {
    max,
    connectTimeoutMs,
    idleTimeoutMs,
    statementTimeoutMs,
    idleTransactionTimeoutMs,
    queryTimeoutMs,
    maxLifetimeSeconds,
    migrationLockTimeoutMs,
    healthQueryTimeoutMs,
    shutdownTimeoutMs,
    migrations: options.migrations !== false,
  };
}

function describeTarget(url: string): Record<string, unknown> | null {
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname || null,
      port: parsed.port ? Number(parsed.port) : null,
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')) || null,
      // Never include user/password: only how TLS is requested, if at all.
      sslmode: parsed.searchParams.get('sslmode') ?? 'default',
    };
  } catch {
    return null;
  }
}

function logQueryFailure(error: unknown, log: OpsLogger, stats: () => DatabasePoolStats): string {
  const category = classifyError(error);
  const fields = { ...errorFields(error), pool: stats() };
  if (category === 'statement_timeout') {
    log.warn('statement_timeout', 'postgres statement timeout', fields);
  } else if (category === 'query_timeout') {
    log.warn('query_timeout', 'postgres query timeout', fields);
  } else if (category === 'idle_transaction_timeout') {
    log.warn('idle_transaction_timeout', 'postgres idle-in-transaction timeout', fields);
  } else {
    log.error('query_failed', 'postgres query failed', fields);
  }
  return category;
}

function shouldDiscardClient(category: string, state: CheckoutState | undefined): boolean {
  if (state?.broken) return true;
  return category === 'connection'
    || category === 'connect_timeout'
    || category === 'pool_closed'
    || category === 'query_timeout'
    || category === 'idle_transaction_timeout'
    || category === 'auth'
    || category === 'database_missing'
    || category === 'timeout';
}

function queryWithDeadline(
  client: PoolClient,
  sql: string,
  params: readonly unknown[],
  timeoutMs: number,
  timeoutMessage: string,
): Promise<QueryResult> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    timer.unref?.();
  });
  const query = client.query({
    text: sql,
    values: [...params],
    query_timeout: timeoutMs,
  });
  return Promise.race([query, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function createPoolRuntime(url: string, config: EffectivePoolConfig, log: OpsLogger): PoolRuntime {
  const pool = new Pool({
    connectionString: url,
    max: config.max,
    min: 0,
    idleTimeoutMillis: config.idleTimeoutMs,
    connectionTimeoutMillis: config.connectTimeoutMs,
    application_name: 'inifore-backend',
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    allowExitOnIdle: false,
    maxLifetimeSeconds: config.maxLifetimeSeconds,
    statement_timeout: config.statementTimeoutMs,
    idle_in_transaction_session_timeout: config.idleTransactionTimeoutMs,
    query_timeout: config.queryTimeoutMs,
  });

  const trackedClients = new Set<PoolClient>();
  const checkoutStates = new WeakMap<PoolClient, CheckoutState>();
  const checkoutListeners = new WeakMap<PoolClient, (error: unknown) => void>();
  let closed = false;
  let closePromise: Promise<void> | null = null;
  let readinessPromise: Promise<DatabaseReadiness> | null = null;
  let lastReadinessKey: string | null = null;

  const stats = (): DatabasePoolStats => ({
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  });

  pool.on('connect', (client) => {
    trackedClients.add(client);
  });
  pool.on('remove', (client) => {
    trackedClients.delete(client);
  });
  pool.on('error', (error) => {
    log.warn('pool_error', 'idle postgres client connection failed', { ...errorFields(error), pool: stats() });
  });
  pool.on('acquire', (client) => {
    const state: CheckoutState = { broken: false, error: null };
    checkoutStates.set(client, state);
    const onError = (error: unknown): void => {
      if (state.broken) return;
      state.broken = true;
      state.error = error;
      log.warn('client_error', 'checked-out postgres client connection failed', {
        ...errorFields(error),
        pool: stats(),
      });
    };
    checkoutListeners.set(client, onError);
    client.on('error', onError);
  });
  pool.on('release', (_error, client) => {
    const listener = checkoutListeners.get(client);
    if (listener) {
      client.removeListener('error', listener);
      checkoutListeners.delete(client);
    }
    checkoutStates.delete(client);
  });

  function isClosed(): boolean {
    return closed;
  }

  function assertOpen(): void {
    if (closed) throw new Error('database pool is closed');
  }

  function logAcquireFailure(error: unknown, context: string): void {
    const category = classifyError(error);
    const fields = { ...errorFields(error), context, pool: stats() };
    if (category === 'pool_exhausted') {
      log.warn('pool_exhausted', 'timed out waiting for a postgres pool connection', fields);
    } else if (category === 'connect_timeout') {
      log.warn('connect_timeout', 'postgres connection attempt timed out', fields);
    } else if (category === 'pool_closed') {
      log.warn('pool_closed', 'postgres pool is closed', fields);
    } else {
      log.error('pool_acquire_failed', 'failed to acquire postgres connection', fields);
    }
  }

  async function acquire(context: string): Promise<PoolClient> {
    try {
      assertOpen();
      return await pool.connect();
    } catch (error) {
      logAcquireFailure(error, context);
      throw error;
    }
  }

  function release(client: PoolClient, error?: unknown): void {
    try {
      if (error === undefined) client.release();
      else client.release(toError(error));
    } catch {
      // A connection already force-closed during shutdown may reject release;
      // never mask the original operation failure.
    }
  }

  function acquireBounded(timeoutMs: number, context: string): Promise<PoolClient> {
    return new Promise((resolveAcquire, rejectAcquire) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        rejectAcquire(error);
      };
      const succeed = (client: PoolClient): void => {
        if (settled) {
          release(client);
          return;
        }
        settled = true;
        if (timer) clearTimeout(timer);
        resolveAcquire(client);
      };
      if (closed) {
        fail(new Error('database pool is closed'));
        return;
      }
      timer = setTimeout(() => {
        fail(new Error(`health check timed out waiting for a postgres connection (${context})`));
      }, timeoutMs);
      timer.unref?.();
      pool.connect().then(succeed, fail);
    });
  }

  function reportReadiness(result: DatabaseReadiness, errorCategory?: string): void {
    const key = `${result.ready}|${result.reason}`;
    if (key === lastReadinessKey) return;
    lastReadinessKey = key;
    const fields: Record<string, unknown> = {
      ready: result.ready,
      reachable: result.reachable,
      schemaReady: result.schemaReady,
      reason: result.reason,
      pool: result.pool,
    };
    if (errorCategory) fields['errorCategory'] = errorCategory;
    if (result.ready) log.info('readiness_changed', 'postgres readiness restored', fields);
    else log.warn('readiness_changed', 'postgres readiness unavailable', fields);
  }

  async function probeReadiness(): Promise<{ result: DatabaseReadiness; errorCategory?: string }> {
    if (closed) {
      return {
        result: { ready: false, reachable: false, schemaReady: false, reason: 'closed', pool: stats() },
      };
    }
    const started = Date.now();
    let client: PoolClient | null = null;
    let errorCategory: string | undefined;
    try {
      client = await acquireBounded(config.healthQueryTimeoutMs, 'readiness');
      const remaining = Math.max(1, config.healthQueryTimeoutMs - (Date.now() - started));
      const result = await queryWithDeadline(
        client,
        READINESS_SQL,
        [],
        remaining,
        'health check timed out during postgres query',
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      const schemaReady = row?.['schema_ready'] === true;
      const readiness: DatabaseReadiness = schemaReady
        ? { ready: true, reachable: true, schemaReady: true, reason: 'ready', pool: stats() }
        : { ready: false, reachable: true, schemaReady: false, reason: 'schema_missing', pool: stats() };
      release(client);
      client = null;
      return { result: readiness };
    } catch (error) {
      errorCategory = classifyError(error);
      if (client) {
        release(client, error);
        client = null;
      }
      const reason: DatabaseReadiness['reason'] = closed
        ? 'closed'
        : errorCategory === 'pool_exhausted'
          ? 'pool_exhausted'
          : errorCategory === 'timeout' || errorCategory === 'connect_timeout' || errorCategory === 'query_timeout'
            ? 'timeout'
            : 'database_unavailable';
      return {
        result: { ready: false, reachable: false, schemaReady: false, reason, pool: stats() },
        errorCategory,
      };
    }
  }

  async function checkReadiness(): Promise<DatabaseReadiness> {
    if (closed) {
      const result: DatabaseReadiness = {
        ready: false, reachable: false, schemaReady: false, reason: 'closed', pool: stats(),
      };
      reportReadiness(result);
      return result;
    }
    if (readinessPromise) return readinessPromise;
    const current = (async () => {
      const { result, errorCategory } = await probeReadiness();
      reportReadiness(result, errorCategory);
      return result;
    })().finally(() => {
      if (readinessPromise === current) readinessPromise = null;
    });
    readinessPromise = current;
    return current;
  }

  async function close(options: DatabaseCloseOptions = {}): Promise<void> {
    if (closePromise) return closePromise;
    closed = true;
    const timeoutMs = validateOption(options.timeoutMs, config.shutdownTimeoutMs, 1, 120_000);
    const started = Date.now();
    closePromise = (async () => {
      const endPromise = pool.end();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`postgres pool close timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref?.();
      });
      try {
        await Promise.race([endPromise, timeout]);
        log.info('pool_closed', 'postgres pool closed', {
          forced: false,
          durationMs: Date.now() - started,
          pool: stats(),
        });
      } catch (error) {
        log.error('pool_close_timeout', 'postgres pool close timed out; forcing client connections closed', {
          ...errorFields(error),
          timeoutMs,
          pool: stats(),
        });
        const clients = [...trackedClients];
        await Promise.all(clients.map((client) => new Promise<void>((resolveEnd) => {
          let done = false;
          const finish = (): void => {
            if (done) return;
            done = true;
            resolveEnd();
          };
          const forceTimer = setTimeout(finish, 250);
          forceTimer.unref?.();
          try {
            client.end(() => {
              clearTimeout(forceTimer);
              finish();
            });
          } catch {
            clearTimeout(forceTimer);
            finish();
          }
        })));
        await Promise.race([endPromise.catch(() => undefined), delay(250)]);
        log.info('pool_closed', 'postgres pool closed', {
          forced: true,
          durationMs: Date.now() - started,
          pool: stats(),
        });
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    return closePromise;
  }

  return {
    pool,
    config,
    log,
    stats,
    acquire,
    acquireBounded,
    release,
    checkoutState: (client) => checkoutStates.get(client),
    checkReadiness,
    close,
    isClosed,
    assertOpen,
  };
}

async function executeRootQuery(
  runtime: PoolRuntime,
  sql: string,
  params: readonly unknown[] = [],
): Promise<QueryResult> {
  const client = await runtime.acquire('query');
  const state = runtime.checkoutState(client);
  try {
    const result = await client.query(sql, [...params]);
    if (state?.broken) {
      runtime.release(client, state.error ?? new Error('postgres client connection failed'));
    } else {
      runtime.release(client);
    }
    return result;
  } catch (error) {
    const category = logQueryFailure(error, runtime.log, runtime.stats);
    const discard = shouldDiscardClient(category, state);
    runtime.release(client, discard ? error : undefined);
    throw error;
  }
}

function createQueryMethods(
  execute: (sql: string, params: readonly unknown[]) => Promise<QueryResult>,
): Pick<Database, 'query' | 'get' | 'all' | 'run' | 'ping'> {
  return {
    async query(sql, params = []) {
      const result = await execute(sql, params);
      return result.rows.map(normalizeRow);
    },
    async all(sql, params = []) {
      const result = await execute(sql, params);
      return result.rows.map(normalizeRow);
    },
    async get(sql, params = []) {
      const result = await execute(sql, params);
      const row = result.rows[0];
      return row ? normalizeRow(row) : null;
    },
    async run(sql, params = []) {
      const result = await execute(sql, params);
      return { changes: result.rowCount ?? 0 };
    },
    async ping() {
      await execute('SELECT 1', []);
    },
  };
}

function abortError(state: { aborted: boolean; fatalError: unknown }): Error {
  if (state.fatalError !== null && state.fatalError !== undefined) return toError(state.fatalError);
  return new Error('postgres transaction is aborted');
}

function createTransactionDatabase(
  runtime: PoolRuntime,
  client: PoolClient,
  state: { aborted: boolean; fatalError: unknown },
  txState: { savepoint: number },
): Database {
  async function executeTxQuery(sql: string, params: readonly unknown[] = []): Promise<QueryResult> {
    if (state.aborted) throw abortError(state);
    const checkout = runtime.checkoutState(client);
    if (checkout?.broken) {
      state.aborted = true;
      state.fatalError = checkout.error ?? new Error('postgres client connection failed');
      throw abortError(state);
    }
    try {
      const result = await client.query(sql, [...params]);
      const after = runtime.checkoutState(client);
      if (after?.broken) {
        state.aborted = true;
        state.fatalError = after.error ?? new Error('postgres client connection failed');
        throw abortError(state);
      }
      return result;
    } catch (error) {
      const category = logQueryFailure(error, runtime.log, runtime.stats);
      if (shouldDiscardClient(category, runtime.checkoutState(client))) {
        state.aborted = true;
        if (state.fatalError === null) state.fatalError = error;
      }
      throw error;
    }
  }

  const queryMethods = createQueryMethods(executeTxQuery);
  const tx: Database = {
    ...queryMethods,
    async transaction<T>(fn: (nested: Database) => Promise<T>): Promise<T> {
      if (state.aborted) throw abortError(state);
      txState.savepoint += 1;
      const name = `inifore_sp_${txState.savepoint}`;
      try {
        await client.query(`SAVEPOINT ${name}`);
      } catch (error) {
        state.aborted = true;
        state.fatalError = error;
        logQueryFailure(error, runtime.log, runtime.stats);
        runtime.log.warn('transaction_failed', 'postgres savepoint could not be created', {
          stage: 'savepoint',
          ...errorFields(error),
          pool: runtime.stats(),
        });
        throw error;
      }
      try {
        const value = await fn(tx);
        if (state.aborted) throw abortError(state);
        await executeTxQuery(`RELEASE SAVEPOINT ${name}`, []);
        return value;
      } catch (error) {
        try {
          const checkout = runtime.checkoutState(client);
          if (checkout?.broken) throw new Error('postgres client connection is not available');
          await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
          await client.query(`RELEASE SAVEPOINT ${name}`);
        } catch (rollbackError) {
          state.aborted = true;
          if (state.fatalError === null) state.fatalError = error;
          runtime.log.error('transaction_rollback_failed', 'postgres savepoint rollback failed', {
            stage: 'savepoint',
            ...errorFields(rollbackError),
            originalErrorName: error instanceof Error ? error.name : 'Error',
            originalErrorMessage: redactedErrorMessage(error),
            pool: runtime.stats(),
          });
        }
        runtime.log.warn('transaction_failed', 'postgres savepoint transaction failed', {
          stage: 'savepoint',
          ...errorFields(error),
          pool: runtime.stats(),
        });
        throw error;
      }
    },
    async ping() {
      await executeTxQuery('SELECT 1', []);
    },
    async checkReadiness() {
      return runtime.checkReadiness();
    },
    stats() {
      return runtime.stats();
    },
    async close() {
      // The pool owns the connection; transactions never end it.
    },
  };
  return tx;
}

function createRootDatabase(runtime: PoolRuntime): Database {
  const queryMethods = createQueryMethods((sql, params) => executeRootQuery(runtime, sql, params));
  return {
    ...queryMethods,
    async transaction<T>(fn: (tx: Database) => Promise<T>): Promise<T> {
      const client = await runtime.acquire('transaction');
      const state = { aborted: false, fatalError: null as unknown };
      const txState = { savepoint: 0 };
      const tx = createTransactionDatabase(runtime, client, state, txState);
      let stage: 'begin' | 'body' | 'commit' = 'begin';
      let releaseError: unknown;
      let completed = false;
      try {
        await client.query('BEGIN');
        stage = 'body';
        const value = await fn(tx);
        if (state.aborted) throw abortError(state);
        const checkout = runtime.checkoutState(client);
        if (checkout?.broken) throw checkout.error ?? new Error('postgres client connection failed');
        stage = 'commit';
        await client.query('COMMIT');
        completed = true;
        return value;
      } catch (error) {
        runtime.log.warn('transaction_failed', 'postgres transaction failed', {
          stage,
          ...errorFields(error),
          pool: runtime.stats(),
        });
        if (stage === 'begin') {
          releaseError = error;
        } else {
          const checkout = runtime.checkoutState(client);
          if (checkout?.broken) {
            releaseError = error;
            runtime.log.error('transaction_rollback_failed', 'postgres transaction rollback skipped after connection failure', {
              stage,
              ...errorFields(error),
              pool: runtime.stats(),
            });
          } else {
            try {
              await client.query('ROLLBACK');
            } catch (rollbackError) {
              releaseError = error;
              runtime.log.error('transaction_rollback_failed', 'postgres transaction rollback failed', {
                stage,
                ...errorFields(rollbackError),
                originalErrorName: error instanceof Error ? error.name : 'Error',
                originalErrorMessage: redactedErrorMessage(error),
                pool: runtime.stats(),
              });
            }
          }
        }
        throw error;
      } finally {
        if (completed) {
          runtime.release(client);
        } else {
          runtime.release(client, releaseError);
        }
      }
    },
    async checkReadiness() {
      return runtime.checkReadiness();
    },
    stats() {
      return runtime.stats();
    },
    close(options?: DatabaseCloseOptions) {
      return runtime.close(options);
    },
  };
}

async function startupProbe(runtime: PoolRuntime, timeoutMs: number): Promise<void> {
  let client: PoolClient | null = null;
  try {
    client = await runtime.acquireBounded(timeoutMs, 'startup');
    await queryWithDeadline(
      client,
      'SELECT 1',
      [],
      timeoutMs,
      'health check timed out during postgres startup probe',
    );
    runtime.release(client);
    client = null;
  } catch (error) {
    if (client) runtime.release(client, error);
    throw error;
  }
}

async function runMigrations(runtime: PoolRuntime): Promise<void> {
  const { config, log } = runtime;
  const client = await runtime.acquire('migrations');
  const started = Date.now();
  const deadline = started + config.migrationLockTimeoutMs;
  let lockAcquired = false;
  let primaryError: unknown = null;
  // undefined (not null) means "release the healthy client normally".
  let releaseError: unknown = undefined;
  let lockTimeoutLogged = false;
  try {
    log.info('migration_lock_wait', 'waiting for postgres migration advisory lock', {
      lockKey: MIGRATION_LOCK_KEY,
      timeoutMs: config.migrationLockTimeoutMs,
    });
    while (!lockAcquired) {
      const result = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [MIGRATION_LOCK_KEY]);
      const row = result.rows[0] as Record<string, unknown> | undefined;
      if (row?.['locked'] === true) {
        lockAcquired = true;
        break;
      }
      if (Date.now() >= deadline) {
        const timeoutError = new Error(`migration lock timeout after ${config.migrationLockTimeoutMs}ms`);
        log.error('migration_lock_timeout', 'timed out waiting for postgres migration advisory lock', {
          lockKey: MIGRATION_LOCK_KEY,
          timeoutMs: config.migrationLockTimeoutMs,
          waitedMs: Date.now() - started,
        });
        lockTimeoutLogged = true;
        throw timeoutError;
      }
      await delay(Math.min(100, Math.max(1, deadline - Date.now())));
    }
    log.info('migration_lock_acquired', 'postgres migration advisory lock acquired', {
      lockKey: MIGRATION_LOCK_KEY,
      waitedMs: Date.now() - started,
    });
    await client.query("SELECT set_config('lock_timeout', $1, false)", [String(config.migrationLockTimeoutMs)]);
    try {
      await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });
      log.info('migrations_applied', 'postgres migrations applied', {
        durationMs: Date.now() - started,
      });
    } finally {
      try {
        await client.query("SELECT set_config('lock_timeout', '0', false)");
      } catch (resetError) {
        log.warn('migration_lock_reset_failed', 'could not reset postgres migration lock_timeout', {
          ...errorFields(resetError),
        });
      }
    }
  } catch (error) {
    primaryError = error;
    releaseError = error;
    if (!lockTimeoutLogged && classifyError(error) !== 'migration_lock_timeout') {
      log.error('migration_failed', 'postgres migrations failed', {
        ...errorFields(error),
        lockAcquired,
      });
    }
    throw error;
  } finally {
    if (lockAcquired) {
      try {
        const checkout = runtime.checkoutState(client);
        if (checkout?.broken) throw new Error('postgres client connection is not available');
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
        log.info('migration_lock_released', 'postgres migration advisory lock released', {
          lockKey: MIGRATION_LOCK_KEY,
          heldMs: Date.now() - started,
        });
      } catch (unlockError) {
        if (primaryError === null) releaseError = unlockError;
        log.error('migration_failed', 'postgres migration lock release failed', {
          ...errorFields(unlockError),
        });
      }
    }
    runtime.release(client, releaseError);
  }
}

/**
 * Opens a PostgreSQL pool, verifies connectivity, and applies pending Drizzle
 * migrations from `drizzle/`. Startup fails fast when the database is absent.
 */
export async function openDatabase(url: string, options: OpenDatabaseOptions = {}): Promise<Database> {
  if (url.trim().length === 0) throw new Error('DATABASE_URL is required to start the backend');
  const log = options.log ?? postgresLog;
  const config = resolvePoolConfig(options, log);
  const target = describeTarget(url);
  log.info('pool_config', 'postgres pool configured', {
    ...config,
    target,
  });
  const runtime = createPoolRuntime(url, config, log);
  try {
    await startupProbe(runtime, config.healthQueryTimeoutMs);
    if (config.migrations) await runMigrations(runtime);
    return createRootDatabase(runtime);
  } catch (error) {
    log.error('database_open_failed', 'postgres database open failed', {
      ...errorFields(error),
      pool: runtime.stats(),
      target,
    });
    await runtime.close({ timeoutMs: config.shutdownTimeoutMs }).catch(() => undefined);
    throw error;
  }
}
