import type { Database } from './db.ts';
import type { WebConfig } from './config.ts';
import { recoverInterruptedJobs, startWorker } from './jobs.ts';
import { createHandlers, reconcileStaleRuns } from './worker.ts';
import { startScheduler } from './scheduler.ts';
import { backendLog, type OpsLogger } from './opsLog.ts';

export interface Lifecycle {
  stop(): Promise<void>;
}

export interface LifecycleDeps {
  db: Database;
  config: WebConfig;
  log?: OpsLogger;
}

/**
 * Owns background-work startup and shutdown for this process: interrupted-job
 * recovery, stale-run reconciliation, the job worker, and the scheduler.
 * Execution behavior is unchanged from the previous inline setup in
 * server.ts; keeping it here is the seam that lets a future worker process
 * run the same handlers without the HTTP server.
 */
export async function startLifecycle(deps: LifecycleDeps): Promise<Lifecycle> {
  const { db, config } = deps;
  const log = deps.log ?? backendLog;
  // This process is taking ownership of the database, so every `running`
  // job belongs to a previous (now dead) process regardless of heartbeat
  // age. Recover with a zero staleness threshold; the worker also sweeps
  // stale jobs periodically with the default threshold while running.
  const recovered = await recoverInterruptedJobs(db, 0);
  const reconciled = await reconcileStaleRuns(db);
  if (recovered > 0 || reconciled.investigations > 0 || reconciled.remediations > 0) {
    log.info('jobs_recovered', `recovered ${recovered} job(s); reconciled ${reconciled.investigations} investigation(s), ${reconciled.remediations} remediation(s)`, {
      recoveredJobs: recovered,
      reconciledInvestigations: reconciled.investigations,
      reconciledRemediations: reconciled.remediations,
    });
  }

  const worker = startWorker(db, {
    handlers: createHandlers({ db, config }),
    timeoutMs: config.jobTimeoutMs,
    onError: (jobId, error) => {
      log.error('job_failed', `job ${jobId} failed`, { jobId, error });
    },
  });
  const scheduler = startScheduler(db, config);

  return {
    async stop(): Promise<void> {
      // Both stop paths are independent; run them together so a slow worker
      // drain does not delay the scheduler's stop (or vice versa), then
      // surface the first failure so shutdown can report a non-zero exit.
      const results = await Promise.allSettled([scheduler.stop(), worker.stop()]);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure && failure.status === 'rejected') throw failure.reason;
    },
  };
}
