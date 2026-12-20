import {
  RUNNER_JOB_HEADER,
  RUNNER_JOB_TTL_MS,
  RUNNER_JOB_VERSION,
  RUNNER_SIGNATURE_HEADER,
  deriveJobToken,
  signWithToken,
} from './protocol.ts';
import type { RunnerJob, RunnerRepoRef, RunnerResult, RunnerTask } from './protocol.ts';

export type RunnerFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface BuildRunnerJobInput {
  jobId: string;
  secret: string;
  repo: RunnerRepoRef;
  task: RunnerTask;
  callbackUrl: string;
  ttlMs?: number;
  now?: Date;
}

/** Builds the signed job contract the server hands to a runner. Pure. */
export function buildRunnerJob(input: BuildRunnerJobInput): RunnerJob {
  const now = input.now ?? new Date();
  const ttl = input.ttlMs ?? RUNNER_JOB_TTL_MS;
  return {
    version: RUNNER_JOB_VERSION,
    jobId: input.jobId,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
    jobToken: deriveJobToken(input.secret, input.jobId),
    repo: input.repo,
    task: input.task,
    callback: { url: input.callbackUrl },
  };
}

export interface DispatchResponse {
  ok: boolean;
  status: number;
  body: string;
}

async function readResponseBody(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 2000);
  } catch {
    return '';
  }
}

/**
 * Sends a job to a hosted runner endpoint (an HTTP receiver in front of a
 * runner pool). The job is signed with its per-job token so the runner can
 * verify it came from this server before touching a checkout.
 */
export async function dispatchRunnerJobEndpoint(input: {
  job: RunnerJob;
  url: string;
  fetchImpl?: RunnerFetch;
}): Promise<DispatchResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = JSON.stringify(input.job);
  const response = await fetchImpl(input.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [RUNNER_JOB_HEADER]: input.job.jobId,
      [RUNNER_SIGNATURE_HEADER]: signWithToken(input.job.jobToken, body),
    },
    body,
  });
  return { ok: response.ok, status: response.status, body: await readResponseBody(response) };
}

export interface RepositoryDispatchBody {
  event_type: 'driftlock-run';
  client_payload: {
    jobId: string;
    jobToken: string;
    /** Server URL the runner fetches the full job from. */
    jobUrl: string;
    callbackUrl: string;
  };
}

/**
 * Payload for GitHub's `repository_dispatch` event. GitHub caps the payload
 * size, so the workflow receives an envelope and fetches the full job
 * (baseline + contracts) from the server with the per-job token.
 */
export function buildRepositoryDispatch(job: RunnerJob, jobUrl: string): RepositoryDispatchBody {
  return {
    event_type: 'driftlock-run',
    client_payload: {
      jobId: job.jobId,
      jobToken: job.jobToken,
      jobUrl,
      callbackUrl: job.callback.url,
    },
  };
}

/**
 * Triggers the runner workflow in a repository that has it installed. This is
 * the GitHub-hosted/Blacksmith path: GitHub starts the runner, which reads
 * `client_payload`, fetches the job, and calls back when done.
 */
export async function dispatchRunnerJobGithub(input: {
  job: RunnerJob;
  jobUrl: string;
  owner: string;
  repo: string;
  token: string;
  apiBase?: string;
  fetchImpl?: RunnerFetch;
}): Promise<DispatchResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const apiBase = input.apiBase ?? 'https://api.github.com';
  const response = await fetchImpl(`${apiBase}/repos/${input.owner}/${input.repo}/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(buildRepositoryDispatch(input.job, input.jobUrl)),
  });
  return { ok: response.ok, status: response.status, body: await readResponseBody(response) };
}

/** Posts a signed result back to the control plane from the runner. */
export async function sendRunnerCallback(input: {
  url: string;
  jobToken: string;
  jobId: string;
  result: RunnerResult;
  fetchImpl?: RunnerFetch;
}): Promise<DispatchResponse> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = JSON.stringify(input.result);
  const response = await fetchImpl(input.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [RUNNER_JOB_HEADER]: input.jobId,
      [RUNNER_SIGNATURE_HEADER]: signWithToken(input.jobToken, body),
    },
    body,
  });
  return { ok: response.ok, status: response.status, body: await readResponseBody(response) };
}
