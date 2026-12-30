import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.ts';
import type { JobDto } from '../api/types.ts';
import { sleep } from './format.ts';

const TERMINAL = ['succeeded', 'failed', 'cancelled'];

function describe(label: string, job: JobDto): string {
  const progress = job.progress ? ` (${Number(job.progress)}%)` : '';
  return `${label}: ${job.message || job.status}${progress}`;
}

async function readJob(jobId: string): Promise<JobDto | null> {
  try {
    return await api<JobDto>(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
  } catch {
    /* transient: the job row may not be readable for a moment */
    return null;
  }
}

/**
 * Follow a background job and expose its banner text.
 *
 * Polls every 1.3 seconds while the job is running, updates `text` with the
 * job's own message, and calls `onDone` exactly once when the job reaches a
 * terminal state. Polling stops when the job id changes or the component
 * unmounts.
 *
 * @param jobId - Job to follow, or null when nothing is running.
 * @param label - Human label shown before the job message.
 * @param initialText - Text to show before the first poll answers.
 * @param onDone - Called once with the terminal job.
 * @returns The banner text, or null when no job is being followed.
 */
export function useJobWatch(
  jobId: string | null,
  label: string,
  initialText: string | null,
  onDone?: (job: JobDto) => void,
): string | null {
  const [text, setText] = useState<string | null>(initialText);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!jobId) {
      setText(null);
      return;
    }
    setText(initialText);
    let cancelled = false;
    void (async () => {
      while (!cancelled) {
        const job = await readJob(jobId);
        if (cancelled) return;
        if (job) {
          setText(describe(label, job));
          if (TERMINAL.includes(job.status)) {
            onDoneRef.current?.(job);
            return;
          }
        }
        await sleep(1300);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `initialText` is the banner's starting label for this job only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, label]);

  return text;
}

/**
 * Wait for an action's job to finish, reporting progress as it goes.
 *
 * @param jobId - Enqueued job id.
 * @param label - Human label for the step.
 * @param onProgress - Receives the banner text after every poll.
 * @throws {ApiError} When the job fails, is cancelled, or takes over twenty
 * minutes (it may still finish in the background).
 */
export async function waitForJob(
  jobId: string,
  label: string,
  onProgress: (text: string) => void,
): Promise<JobDto> {
  const started = Date.now();
  for (;;) {
    const job = await readJob(jobId);
    if (job) {
      onProgress(describe(label, job));
      if (job.status === 'succeeded') return job;
      if (job.status === 'failed' || job.status === 'cancelled') {
        throw new ApiError(job.error || `${label} failed.`);
      }
    }
    if (Date.now() - started > 20 * 60 * 1000) {
      throw new ApiError(`${label} is taking too long. It may still finish in the background.`);
    }
    await sleep(1300);
  }
}
