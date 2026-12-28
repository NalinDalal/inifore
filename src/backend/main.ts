import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.ts';
import { openDatabase } from './db.ts';
import { startLifecycle } from './lifecycle.ts';
import { createBackendHandler } from './api.ts';

/**
 * Independent Inifore backend process (daemon). Owns the database, GitHub
 * connection, scheduler, job worker, and engine. Serves JSON APIs only:
 * clients (web frontend, CLI, desktop) connect over HTTP and can come and
 * go without affecting this process.
 */
export async function startBackend(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(resolve(config.dataDir, 'driftlock.db'));
  const lifecycle = startLifecycle({ db, config });

  const server = createServer(createBackendHandler({ db, config }));
  server.listen(config.port, config.host, () => {
    console.log(`[inifore-backend] listening on http://${config.host}:${config.port} (api/v1)`);
    console.log(`[inifore-backend] data directory: ${config.dataDir}`);
    console.log(`[inifore-backend] agent: ${config.agentCmd ?? 'not configured (investigation and remediation disabled)'}`);
    console.log(`[inifore-backend] auto-sync: ${config.autoSyncMs > 0 ? `${config.autoSyncMs}ms` : 'disabled'} | autopilot: ${config.autopilot}`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[inifore-backend] ${signal} received, stopping`);
    await lifecycle.stop();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startBackend().catch((error: unknown) => {
    console.error('[inifore-backend] failed to start:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
