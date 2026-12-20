#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseRunnerJob } from './runner/protocol.ts';
import type { RunnerJob, RunnerResult } from './runner/protocol.ts';
import { runJob, runJobAndNotify } from './runner/runJob.ts';
import type { DispatchResponse } from './runner/dispatch.ts';

interface RunJobArgs {
  jobFile: string | null;
  jobUrl: string | null;
  jobToken: string | null;
  workdir: string;
  notify: boolean;
  resultOut: string | null;
}

function takeFlag(argv: readonly string[], name: string): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) { value = arg.slice(name.length + 3); continue; }
    rest.push(arg);
  }
  return { value, rest };
}

function parseArgs(argv: readonly string[]): RunJobArgs {
  const jobFile = takeFlag(argv, 'job');
  const jobUrl = takeFlag(jobFile.rest, 'job-url');
  const jobToken = takeFlag(jobUrl.rest, 'job-token');
  const workdir = takeFlag(jobToken.rest, 'workdir');
  const resultOut = takeFlag(workdir.rest, 'result-out');
  return {
    jobFile: jobFile.value,
    jobUrl: jobUrl.value,
    jobToken: jobToken.value,
    workdir: resolve(workdir.value ?? '.'),
    notify: !argv.includes('--no-notify'),
    resultOut: resultOut.value ? resolve(resultOut.value) : null,
  };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function loadJobText(args: RunJobArgs): Promise<string> {
  if (args.jobFile) {
    if (args.jobFile === '-') return readStdin();
    return readFile(resolve(args.jobFile), 'utf8');
  }
  if (args.jobUrl) {
    if (!args.jobToken) throw new Error('--job-token is required with --job-url');
    const response = await fetch(args.jobUrl, {
      headers: { authorization: `Bearer ${args.jobToken}`, accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`fetching job failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
    return response.text();
  }
  throw new Error('pass --job <path|-> or --job-url <url> --job-token <token>');
}

function printResult(job: RunnerJob, result: RunnerResult, callback: DispatchResponse | null): void {
  console.log(`job: ${result.jobId}`);
  console.log(`repo: ${job.repo.owner && job.repo.name ? `${job.repo.owner}/${job.repo.name}` : (job.repo.localPath ?? 'checkout')}`);
  console.log(`status: ${result.status}`);
  if (result.report) {
    console.log(`proven: ${result.report.proven ? 'yes' : 'no'}`);
    for (const gate of result.report.proof?.gates ?? []) {
      console.log(`  ${gate.passed ? 'PASS' : 'FAIL'} ${gate.name}: ${gate.detail}`);
    }
    console.log(`test integrity: ${result.report.integrity.preserved ? 'preserved' : 'BROKEN'}`);
  }
  if (result.reason) console.log(`reason: ${result.reason}`);
  console.log(`changed files: ${result.changedFiles.length}`);
  for (const file of result.changedFiles) console.log(`  - ${file}`);
  if (result.branch) console.log(`branch: ${result.branch}`);
  if (result.prUrl) console.log(`pull request: ${result.prUrl}`);
  if (callback) console.log(`callback: ${callback.status} ${callback.ok ? 'ok' : callback.body.slice(0, 200)}`);
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== 'run-job') {
    console.error('usage: node src/runner.ts run-job --job <path|-> | --job-url <url> --job-token <token> [--workdir <dir>] [--no-notify] [--result-out <file>]');
    return 2;
  }
  const args = parseArgs(rest);
  let job: RunnerJob | null;
  try {
    const text = await loadJobText(args);
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    job = parseRunnerJob(parsed);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (!job) {
    console.error('invalid runner job payload');
    return 2;
  }

  let result: RunnerResult;
  let callback: DispatchResponse | null = null;
  if (args.notify) {
    const outcome = await runJobAndNotify({ job, workdir: args.workdir });
    result = outcome.result;
    callback = outcome.callback;
  } else {
    result = await runJob({ job, workdir: args.workdir });
  }

  if (args.resultOut) {
    await writeFile(args.resultOut, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  }
  printResult(job, result, callback);
  if (!args.notify) return result.status === 'succeeded' ? 0 : 1;
  if (!callback || !callback.ok) return 1;
  return result.status === 'succeeded' ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(`runner failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
