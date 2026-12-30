import { createServer, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.ts';
import { openDatabase } from './db.ts';
import { startLifecycle } from './lifecycle.ts';
import type { Lifecycle } from './lifecycle.ts';
import { createBackendHandler } from './api.ts';
import { backendLog, errorFields, postgresLog } from './opsLog.ts';

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, ms);
    timer.unref?.();
  });
}

/**
 * Exits with `code` without truncating buffered log writes: a pending pipe
 * write keeps the event loop alive, so the process exits naturally once the
 * logs are flushed; the unref'd timer is a safety net for lingering handles.
 */
function exitWhenFlushed(code: number, forceAfterMs = 2_000): void {
  process.exitCode = code;
  const safety = setTimeout(() => { process.exit(code); }, forceAfterMs);
  safety.unref?.();
}

/** Resolves true when `work` settles before `timeoutMs`, false on timeout. */
async function settlesWithin(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  if (timeoutMs <= 0) return false;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout(false), timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([work.then(() => true, () => true), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface StageOutcome {
  ok: boolean;
  reason?: unknown;
}

/**
 * Settles `work` within `timeoutMs`, reporting failure distinctly from a
 * rejection so shutdown can exit non-zero for either cause.
 */
async function outcomeWithin(work: Promise<unknown>, timeoutMs: number): Promise<StageOutcome> {
  if (timeoutMs <= 0) return { ok: false, reason: new Error('shutdown budget exhausted') };
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<StageOutcome>((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout({ ok: false, reason: new Error(`stage exceeded ${timeoutMs}ms`) }), timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      work.then(
        () => ({ ok: true }),
        (reason: unknown) => ({ ok: false, reason }),
      ),
      timeout,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Independent Inifore backend process (daemon). Owns the database, GitHub
 * connection, scheduler, job worker, and engine. Serves JSON APIs only:
 * clients (web frontend, CLI, desktop) connect over HTTP and can come and
 * go without affecting this process.
 */
export async function startBackend(): Promise<void> {
  const config = loadConfig();
  const log = backendLog;
  // Startup fails fast (and exits non-zero) when PostgreSQL is unreachable or
  // migrations cannot run: the HTTP server never binds before that happens.
  const db = await openDatabase(config.databaseUrl, { log: postgresLog });
  let lifecycle: Lifecycle;
  try {
    lifecycle = await startLifecycle({ db, config, log });
  } catch (error) {
    await db.close({ timeoutMs: config.shutdownTimeoutMs }).catch(() => undefined);
    throw error;
  }

  let shuttingDown = false;
  const activeResponses = new Set<ServerResponse>();
  const isSse = (res: ServerResponse): boolean =>
    String(res.getHeader('content-type') ?? '').includes('text/event-stream');

  const handler = createBackendHandler({ db, config, log, isShuttingDown: () => shuttingDown });
  const server = createServer((req, res) => {
    activeResponses.add(res);
    const forget = (): void => { activeResponses.delete(res); };
    res.once('close', forget);
    res.once('finish', forget);
    void handler(req, res).catch((error: unknown) => {
      // The handler maps route errors itself; this is the last resort so a
      // failed response still terminates instead of leaking a socket.
      log.error('request_failed', 'request failed outside route handling', { ...errorFields(error) });
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end('{"error":"The request failed. The server logged the details."}\n');
      } else {
        res.end();
      }
    });
  });
  server.once('error', (error) => {
    log.error('listen_failed', '[inifore-backend] failed to listen', { ...errorFields(error) });
    // Close the freshly opened pool so the process exits promptly after the
    // log line flushes, instead of lingering on idle sockets.
    void db.close({ timeoutMs: config.shutdownTimeoutMs })
      .catch(() => undefined)
      .then(() => { exitWhenFlushed(1); });
  });
  server.listen(config.port, config.host, () => {
    log.info('listening', `[inifore-backend] listening on http://${config.host}:${config.port} (api/v1)`, {
      host: config.host,
      port: config.port,
    });
    log.info('startup_ready', '[inifore-backend] database: ready', { dataDir: config.dataDir });
    log.info('startup_config', '[inifore-backend] background work configured', {
      agent: config.agentCmd ?? 'not configured (investigation and remediation disabled)',
      autoSyncMs: config.autoSyncMs,
      autopilot: config.autopilot,
    });
  });

  /**
   * Bounded shutdown drain: stop accepting connections, let in-flight
   * non-SSE requests finish, end open SSE streams, then force-close whatever
   * remains when the deadline passes. Never hangs.
   */
  const drainHttp = async (timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    const left = (): number => Math.max(0, deadline - Date.now());
    let timedOut = false;

    const closed = new Promise<void>((resolveClosed) => {
      if (!server.listening) { resolveClosed(); return; }
      server.close(() => resolveClosed());
    });
    // Drop idle keep-alive sockets immediately; active requests keep theirs.
    server.closeIdleConnections();

    while (left() > 0) {
      // Reap keep-alive sockets that went idle while we wait: a socket idle
      // now was not idle when closeIdleConnections() ran at the start.
      server.closeIdleConnections();
      const pending = [...activeResponses].filter((res) => !isSse(res));
      if (pending.length === 0) break;
      await delay(25);
    }
    if ([...activeResponses].some((res) => !isSse(res))) timedOut = true;

    // Open SSE streams never finish on their own; end them explicitly.
    for (const res of [...activeResponses]) {
      if (!isSse(res)) continue;
      try { res.end(); } catch { /* connection already gone */ }
    }
    const sseDeadline = Date.now() + Math.min(1_000, left());
    while (activeResponses.size > 0 && Date.now() < sseDeadline) {
      if ([...activeResponses].every((res) => !isSse(res))) break;
      await delay(25);
    }

    // Wait for every connection to close — reaping sockets that only became
    // idle during the drain — and force-close only when the budget is gone.
    let fullyClosed = false;
    while (left() > 0) {
      server.closeIdleConnections();
      if (await settlesWithin(closed, 50)) {
        fullyClosed = true;
        break;
      }
    }
    if (!fullyClosed) {
      timedOut = true;
      server.closeAllConnections();
      await settlesWithin(closed, 1_000);
    }
    return timedOut;
  };

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      log.warn('shutdown_signal_ignored', `[inifore-backend] ${signal} received during shutdown; ignoring`, { signal });
      return;
    }
    shuttingDown = true;
    const started = Date.now();
    const budget = Math.max(1, config.shutdownTimeoutMs);
    const left = (): number => Math.max(1, budget - (Date.now() - started));
    log.info('shutdown_started', `[inifore-backend] ${signal} received, stopping`, {
      signal,
      timeoutMs: budget,
    });
    let exitCode = 0;

    // Background work and HTTP drain are independent; run them together so
    // each gets the full remaining budget instead of serial halves.
    const [lifecycleOutcome, httpTimedOut] = await Promise.all([
      outcomeWithin(lifecycle.stop(), left()),
      drainHttp(left()),
    ]);
    if (!lifecycleOutcome.ok) {
      exitCode = 1;
      log.error('shutdown_timeout', 'background work did not stop within the shutdown budget', {
        stage: 'background',
        timeoutMs: budget,
        durationMs: Date.now() - started,
        ...errorFields(lifecycleOutcome.reason ?? new Error('unknown shutdown failure')),
      });
    }
    if (httpTimedOut) {
      exitCode = 1;
      log.error('shutdown_timeout', 'HTTP drain exceeded the shutdown budget; connections force-closed', {
        stage: 'http',
        timeoutMs: budget,
        durationMs: Date.now() - started,
        activeResponses: activeResponses.size,
      });
    }

    try {
      await db.close({ timeoutMs: left() });
      log.info('database_closed', 'postgres pool closed', { durationMs: Date.now() - started });
    } catch (error) {
      exitCode = 1;
      log.error('shutdown_failed', 'failed to close the postgres pool', {
        stage: 'database',
        ...errorFields(error),
        durationMs: Date.now() - started,
      });
    }

    log.info('shutdown_complete', '[inifore-backend] shutdown complete', {
      exitCode,
      durationMs: Date.now() - started,
    });
    exitWhenFlushed(exitCode);
  };
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startBackend().catch((error: unknown) => {
    // Keep the historical prefix operators and tests grep for, as a
    // structured redacted log line on stderr.
    backendLog.error('startup_failed', `[inifore-backend] failed to start: ${error instanceof Error ? error.message : String(error)}`, {
      ...errorFields(error),
    });
    exitWhenFlushed(1);
  });
}
