import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runJob } from './runJob.ts';
import { parseRunnerJob } from './protocol.ts';
import { RUNNER_JOB_HEADER, RUNNER_SIGNATURE_HEADER, signWithToken } from './protocol.ts';

interface Env {
  DRIFTLOCK_JOB_ID: string;
  DRIFTLOCK_JOB_TOKEN: string;
  DRIFTLOCK_JOB_URL: string;
  DRIFTLOCK_CALLBACK_URL: string;
  GITHUB_WORKSPACE?: string;
  RUNNER_TEMP?: string;
}

function readEnv(): Env {
  const required = ['DRIFTLOCK_JOB_ID', 'DRIFTLOCK_JOB_TOKEN', 'DRIFTLOCK_JOB_URL', 'DRIFTLOCK_CALLBACK_URL'] as const;
  for (const key of required) {
    if (!process.env[key]) {
      console.error(`missing required env ${key}`);
      process.exit(2);
    }
  }
  return process.env as unknown as Env;
}

async function main(): Promise<void> {
  const env = readEnv();
  const workdir = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const response = await fetch(env.DRIFTLOCK_JOB_URL, {
    headers: {
      [RUNNER_JOB_HEADER]: env.DRIFTLOCK_JOB_ID,
      [RUNNER_SIGNATURE_HEADER]: signWithToken(env.DRIFTLOCK_JOB_TOKEN, ''),
    },
  });
  // The job fetch endpoint may require the per-job token as a header or query; fall back to POST-less GET.
  let jobJson: unknown = null;
  if (response.ok) {
    jobJson = await response.json();
  } else {
    // Some control planes expect the token in Authorization.
    const response2 = await fetch(env.DRIFTLOCK_JOB_URL, {
      headers: { authorization: `Bearer ${env.DRIFTLOCK_JOB_TOKEN}` },
    });
    if (!response2.ok) {
      console.error(`failed to fetch job: ${response.status} ${response2.status}`);
      process.exit(3);
    }
    jobJson = await response2.json();
  }
  const job = parseRunnerJob(jobJson);
  if (!job) {
    console.error('invalid runner job payload');
    process.exit(4);
  }
  if (job.jobId !== env.DRIFTLOCK_JOB_ID) {
    console.error('job id mismatch');
    process.exit(5);
  }
  const result = await runJob({ job, workdir });
  const outPath = join(workdir, '.inifore', 'runner-result.json');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(result), 'utf8');
  // Clean up sensitive temp files best-effort.
  process.exit(result.status === 'succeeded' ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
