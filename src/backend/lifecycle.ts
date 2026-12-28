import type { Database } from './db.ts';
import type { WebConfig } from './config.ts';
import { recoverInterruptedJobs, startWorker } from './jobs.ts';
import { createHandlers, reconcileStaleRuns } from './worker.ts';
import { startScheduler } from './scheduler.ts';

export interface Lifecycle {
  stop(): Promise<void>;
}

/**
 * Owns background-work startup and shutdown for this process: interrupted-job
 * recovery, stale-run reconciliation, the job worker, and the scheduler.
 * Execution behavior is unchanged from the previous inline setup in
 * server.ts; keeping it here is the seam that lets a future worker process
 * run the same handlers without the HTTP server.
 */
export function startLifecycle(deps: { db: Database; config: WebConfig }): Lifecycle {
  const { db, config } = deps;
  // This process is taking ownership of the database, so every `running`
  // job belongs to a previous (now dead) process regardless of heartbeat
  // age. Recover with a zero staleness threshold; the worker also sweeps
  // stale jobs periodically with the default threshold while running.
  const recovered = recoverInterruptedJobs(db, 0);
  const reconciled = reconcileStaleRuns(db);
  if (recovered > 0 || reconciled.investigations > 0 || reconciled.remediations > 0) {
    console.log(`[inifore] recovered ${recovered} job(s); reconciled ${reconciled.investigations} investigation(s), ${reconciled.remediations} remediation(s)`);
  }

  const worker = startWorker(db, {
    handlers: createHandlers({ db, config }),
    timeoutMs: config.jobTimeoutMs,
    onError: (jobId, error) => {
      console.error(`[inifore] job ${jobId} failed:`, error instanceof Error ? error.message : error);
    },
  });
  const scheduler = startScheduler(db, config);

  return {
    async stop(): Promise<void> {
      scheduler.stop();
      await worker.stop();
    },
  };
}
