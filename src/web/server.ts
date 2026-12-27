import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.ts';
import { openDatabase } from './db.ts';
import { recoverInterruptedJobs, startWorker } from './jobs.ts';
import { createApp } from './app.ts';
import { createHandlers, reconcileStaleRuns } from './worker.ts';
import { startScheduler } from './scheduler.ts';

export async function startServer(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(`${config.dataDir}/driftlock.db`);

  const recovered = recoverInterruptedJobs(db);
  const reconciled = reconcileStaleRuns(db);
  if (recovered > 0 || reconciled.investigations > 0 || reconciled.remediations > 0) {
    console.log(`[driftlock] recovered ${recovered} job(s); reconciled ${reconciled.investigations} investigation(s), ${reconciled.remediations} remediation(s)`);
  }

  const worker = startWorker(db, {
    handlers: createHandlers({ db, config }),
    timeoutMs: config.jobTimeoutMs,
    onError: (jobId, error) => {
      console.error(`[driftlock] job ${jobId} failed:`, error instanceof Error ? error.message : error);
    },
  });
  const scheduler = startScheduler(db, config);

  const server = createServer(createApp({ db, config }));
  server.listen(config.port, config.host, () => {
    console.log(`[driftlock] listening on http://${config.host}:${config.port}`);
    console.log(`[driftlock] data directory: ${config.dataDir}`);
    console.log(`[driftlock] agent: ${config.agentCmd ?? 'not configured (investigation and remediation disabled)'}`);
    console.log(`[driftlock] auto-sync: ${config.autoSyncMs > 0 ? `${config.autoSyncMs}ms` : 'disabled'} | autopilot: ${config.autopilot}`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[driftlock] ${signal} received, stopping`);
    scheduler.stop();
    await worker.stop();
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
  startServer().catch((error: unknown) => {
    console.error('[driftlock] failed to start:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
