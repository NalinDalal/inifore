import type { Database } from './db.ts';
import type { WebConfig } from './config.ts';
import { enqueueJob } from './jobs.ts';

export interface Scheduler {
  stop: () => Promise<void>;
  tick: () => Promise<number>;
}

/**
 * Periodically enqueues sync jobs for monitored repos. Disabled when
 * `autoSyncMs` is 0. Jobs are deduped by enqueueJob, so overlapping ticks are safe.
 */
export function startScheduler(db: Database, config: WebConfig): Scheduler {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let activeTick: Promise<number> | null = null;

  async function monitoredRepos(): Promise<Array<{ id: string; user_id: string }>> {
    const rows = await db.all(
      'SELECT id, user_id FROM repos WHERE removed_at IS NULL AND monitoring = TRUE',
    );
    return rows.map((row) => ({ id: String(row['id']), user_id: String(row['user_id']) }));
  }

  async function runTick(): Promise<number> {
    if (stopped || config.autoSyncMs <= 0) return 0;
    const repos = await monitoredRepos();
    let enqueued = 0;
    for (const repo of repos) {
      // stop() may have flipped `stopped` while the repo list was in flight;
      // a stopping scheduler must not enqueue further work.
      if (stopped) break;
      const result = await enqueueJob(db, {
        userId: String(repo.user_id),
        type: 'sync_repo',
        payload: { repoId: String(repo.id) },
        dedupeKey: `sync:${String(repo.id)}`,
      });
      if (!result.existing) enqueued += 1;
    }
    return enqueued;
  }

  // A polling interval or explicit concurrent call must not start a second
  // tick while a previous async tick is still in flight.
  function tick(): Promise<number> {
    if (activeTick) return activeTick;
    const current = (async () => {
      try {
        return await runTick();
      } finally {
        activeTick = null;
      }
    })();
    activeTick = current;
    return current;
  }

  if (config.autoSyncMs > 0) {
    timer = setInterval(() => {
      void tick().catch(() => { /* scheduler must not crash server */ });
    }, config.autoSyncMs);
    timer.unref();
  }

  return {
    tick,
    // The synchronous prefix (stopped flag + timer clear) runs before the
    // returned promise, so callers that do not await still stop scheduling
    // immediately; awaiting waits for an in-flight tick to drain.
    stop(): Promise<void> {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (!activeTick) return Promise.resolve();
      return activeTick.then(
        () => undefined,
        () => undefined,
      );
    },
  };
}
