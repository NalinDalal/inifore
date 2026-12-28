import type { Database } from './db.ts';
import type { WebConfig } from './config.ts';
import { enqueueJob } from './jobs.ts';
import { nowIso } from './db.ts';

export interface Scheduler {
  stop: () => void;
  tick: () => number;
}

/**
 * Periodically enqueues sync jobs for monitored repos. Disabled when
 * `autoSyncMs` is 0. Jobs are deduped by enqueueJob, so overlapping ticks are safe.
 */
export function startScheduler(db: Database, config: WebConfig): Scheduler {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  function tick(): number {
    if (stopped || config.autoSyncMs <= 0) return 0;
    const repos = db.prepare(
      "SELECT id, user_id FROM repos WHERE removed_at IS NULL AND monitoring = 1"
    ).all() as Array<{ id: string; user_id: string }>;
    let enqueued = 0;
    for (const repo of repos) {
      const result = enqueueJob(db, {
        userId: String(repo.user_id),
        type: 'sync_repo',
        payload: { repoId: String(repo.id) },
        dedupeKey: `sync:${String(repo.id)}`,
      });
      if (!result.existing) enqueued += 1;
    }
    if (enqueued > 0) {
      db.prepare('UPDATE repos SET last_sync_error = COALESCE(last_sync_error, NULL) WHERE 0').run();
    }
    void nowIso;
    return enqueued;
  }

  if (config.autoSyncMs > 0) {
    timer = setInterval(() => {
      try { tick(); } catch { /* scheduler must not crash server */ }
    }, config.autoSyncMs);
    timer.unref();
  }

  return {
    tick,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
