import { useEffect } from 'react';
import { openEventStream } from '../api/client.ts';
import type { JobDto } from '../api/types.ts';
import { bumpSoon, showFlash, useAppState } from '../state/store.ts';

function isJob(value: unknown): value is JobDto {
  return value !== null && typeof value === 'object' && 'id' in value && 'status' in value;
}

/** Extract the job list from a `snapshot` frame, or a single `job` frame. */
function jobsOf(payload: unknown): JobDto[] {
  if (!payload || typeof payload !== 'object') return [];
  if ('jobs' in payload && Array.isArray(payload.jobs)) return payload.jobs.filter(isJob);
  return isJob(payload) ? [payload] : [];
}

/**
 * Keep the SSE stream (`/api/v1/events`) open while signed in.
 *
 * The stream only reports background job progress: a finished job triggers a
 * coalesced data refresh, and a failed one raises a toast. Disconnects are
 * expected (backend restart, laptop sleep), so the stream reconnects after
 * three seconds; backend work never depends on this connection.
 */
export function useEvents(): void {
  const { authenticated, apiKey } = useAppState();

  useEffect(() => {
    if (!authenticated && !apiKey) return;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const connect = async (): Promise<void> => {
      try {
        const response = await openEventStream(controller.signal);
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index = buffer.indexOf('\n\n');
          while (index >= 0) {
            const block = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            if (block.startsWith('event: job') || block.startsWith('event: snapshot')) {
              const line = block.split('\n').find((candidate) => candidate.startsWith('data: '));
              if (line) {
                try {
                  const data: unknown = JSON.parse(line.slice(6));
                  const finished = jobsOf(data).find((job) => job.status === 'succeeded' || job.status === 'failed');
                  if (finished) {
                    if (finished.status === 'failed') {
                      showFlash(
                        `Background step failed: ${finished.error || finished.type || 'job'}. See the change or repository for details.`,
                        'danger',
                      );
                    }
                    bumpSoon();
                  }
                } catch {
                  /* ignore malformed frames */
                }
              }
            }
            index = buffer.indexOf('\n\n');
          }
        }
      } catch {
        /* client disconnected or backend restarting; retried below */
      } finally {
        if (!disposed && !controller.signal.aborted) {
          retryTimer = setTimeout(() => {
            if (!disposed) void connect();
          }, 3000);
        }
      }
    };

    void connect();

    return () => {
      disposed = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      controller.abort();
    };
  }, [authenticated, apiKey]);
}
