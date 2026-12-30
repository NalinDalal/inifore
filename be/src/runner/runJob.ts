import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { runFix } from '../agent/fixRun.ts';
import type { FixArgs } from '../agent/fixRun.ts';
import { buildPrPackage } from '../agent/deliver.ts';
import type { FixRunResult } from '../agent/fixRun.ts';
import type { RemediationReport } from '../agent/loop.ts';
import { httpFetcher } from '../observer/fetchSource.ts';
import type { Fetcher } from '../observer/types.ts';
import { isExpired } from './protocol.ts';
import type { RunnerJob, RunnerResult } from './protocol.ts';
import { sendRunnerCallback } from './dispatch.ts';
import type { DispatchResponse, RunnerFetch } from './dispatch.ts';

const exec = promisify(execFile);

export interface RunJobInput {
  job: RunnerJob;
  /** Working directory where a remote checkout is cloned, or an existing checkout. */
  workdir: string;
  fetcher?: Fetcher;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

export interface RunJobAndNotifyInput extends RunJobInput {
  fetchImpl?: RunnerFetch;
}

export interface RunJobAndNotifyOutcome {
  result: RunnerResult;
  callback: DispatchResponse | null;
}

async function git(repo: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await exec('git', [...args], {
    cwd: repo,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...(env ?? process.env), GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout;
}

async function isGitRepo(path: string): Promise<boolean> {
  try {
    await git(path, ['rev-parse', '--git-dir']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Captures the working-tree diff for changed files, including new files via
 * intent-to-add, then restores the index so packaging can stage selectively.
 */
async function capturePatch(repo: string, files: readonly string[]): Promise<string> {
  if (files.length === 0) return '';
  await git(repo, ['add', '-N', '--', ...files]).catch(() => '');
  try {
    return await git(repo, ['diff', '--no-color', '--', ...files]);
  } finally {
    await git(repo, ['reset', '-q', '--', ...files]).catch(() => '');
  }
}

async function resolveCheckout(job: RunnerJob, workdir: string, env: NodeJS.ProcessEnv): Promise<string> {
  if (job.repo.localPath) {
    const local = resolve(job.repo.localPath);
    if (!existsSync(local) || !(await isGitRepo(local))) {
      throw new Error(`runner local checkout is not a git repository: ${local}`);
    }
    return local;
  }
  const candidate = resolve(workdir);
  if (existsSync(candidate) && await isGitRepo(candidate)) return candidate;
  if (!job.repo.cloneUrl) {
    throw new Error('runner job has neither a local checkout nor a clone URL');
  }
  const target = join(candidate, 'checkout');
  if (existsSync(join(target, '.git'))) return target;
  await mkdir(candidate, { recursive: true });
  await exec('git', [
    'clone', '--no-tags', '--single-branch',
    '--branch', job.repo.defaultBranch,
    job.repo.cloneUrl, target,
  ], { env: { ...env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 16 * 1024 * 1024 });
  return target;
}

function nonArtifact(files: readonly string[]): string[] {
  return files.filter((file) => file !== '.inifore' && !file.startsWith('.inifore/'));
}

/** Packages a proven fix onto a local branch and returns title/body/branch. */
async function packageBranch(
  checkout: string,
  report: RemediationReport,
  base: string,
  env: NodeJS.ProcessEnv,
): Promise<{ branch: string; title: string; body: string; files: string[] } | null> {
  const files = nonArtifact(report.changedFiles);
  if (files.length === 0) return null;
  const pkg = buildPrPackage({ report, base });
  try {
    await git(checkout, ['checkout', '-b', pkg.branch]);
    await git(checkout, ['add', '--', ...files]);
    await git(checkout, [
      '-c', 'user.email=inifore@users.noreply.github.com',
      '-c', 'user.name=DriftLock',
      'commit', '-m', `${pkg.title}\n\nProven by DriftLock remediation gates (red/green/conformance) with test integrity preserved.`,
    ], env);
    return { branch: pkg.branch, title: pkg.title, body: pkg.body, files };
  } catch {
    // Packaging a branch is best-effort; the verified patch still travels in the result.
    await git(checkout, ['checkout', '-']).catch(() => '');
    return null;
  }
}

async function openDraftPrIfConfigured(input: {
  job: RunnerJob;
  checkout: string;
  packaged: { branch: string; title: string; body: string; files: string[] };
  env: NodeJS.ProcessEnv;
  fetchImpl?: RunnerFetch;
}): Promise<string | null> {
  const token = input.env.INIFORE_PR_TOKEN ?? input.env.DRIFTLOCK_PR_TOKEN ?? input.env.GITHUB_TOKEN ?? null;
  const { owner, name, cloneUrl } = input.job.repo;
  if (!input.job.task.createPr || !token || !owner || !name || !cloneUrl) return null;
  try {
    const { openDraftPullRequest } = await import('../backend/github.ts');
    const changes = [];
    for (const path of input.packaged.files) {
      const content = await readFile(join(input.checkout, path), 'utf8');
      changes.push({ path, content });
    }
    const created = await openDraftPullRequest({
      token,
      owner,
      repo: name,
      baseBranch: input.job.repo.defaultBranch,
      branch: input.packaged.branch,
      title: input.packaged.title,
      body: input.packaged.body,
      files: changes,
      fetchImpl: input.fetchImpl,
    });
    return created.url;
  } catch {
    // PR creation is an optional convenience; proof never depends on it.
    return null;
  }
}

function failedResult(jobId: string, startedAt: string, reason: string): RunnerResult {
  return {
    version: 1,
    jobId,
    status: 'failed',
    reason,
    report: null,
    branch: null,
    patch: null,
    changedFiles: [],
    files: [],
    prUrl: null,
    startedAt,
    finishedAt: new Date().toISOString(),
  };
}

/**
 * Executes one runner job: checkout the pinned revision, write the server's
 * baseline/contracts into `.inifore`, run the remediation loop, then package
 * a local branch + patch. No server state is touched; the result is returned.
 */
export async function runJob(input: RunJobInput): Promise<RunnerResult> {
  const { job } = input;
  const env = input.env ?? process.env;
  const now = input.now ?? Date.now;
  const startedAt = new Date(now()).toISOString();

  if (isExpired(job.expiresAt, now())) {
    return failedResult(job.jobId, startedAt, 'runner job token has expired');
  }
  if (!job.task.agentCmd) {
    return failedResult(job.jobId, startedAt, 'no agent command was provided for this job');
  }

  let checkout: string;
  try {
    checkout = await resolveCheckout(job, input.workdir, env);
    if (job.task.commit) {
      await git(checkout, ['checkout', '--detach', job.task.commit], env);
    }
  } catch (error) {
    return failedResult(job.jobId, startedAt, `checkout failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  const outDir = join(checkout, '.inifore');
  await mkdir(outDir, { recursive: true });
  const baselinePath = join(outDir, 'runner-baseline.json');
  const contractsPath = join(outDir, 'runner-contracts.json');
  await writeFile(baselinePath, job.task.baseline, 'utf8');
  await writeFile(contractsPath, job.task.contracts, 'utf8');

  const base = job.task.base ?? (await git(checkout, ['rev-parse', 'HEAD'], env)).trim();
  const args: FixArgs = {
    repo: checkout,
    watch: job.task.watch,
    baselinePath,
    contractsPath,
    outDir,
    update: false,
    quiet: true,
    watchOnly: true,
    agent: job.task.agentCmd,
    base,
    test: job.task.testCmd,
    maxRounds: job.task.maxRounds,
    allowDirty: true,
    prepareOnly: false,
    investigation: job.task.investigation ?? null,
    trustAgentProof: job.task.trustAgentProof === true,
    proofMode: job.task.proofMode ?? (job.task.trustAgentProof ? 'agent_attested_unsafe' : 'deterministic'),
    event: job.task.event ? {
      id: job.jobId,
      provider: job.task.event.provider,
      sourceId: job.task.event.sourceId,
      sourceKind: job.task.event.sourceKind,
      signal: job.task.event.sourceKind === 'spec' ? 'spec' : 'announcement',
      detectedAt: job.task.event.detectedAt,
      status: 'new',
      summary: job.task.event.summary,
      before: null,
      after: { snapshotId: '', hash: '', url: job.task.watch[0]?.url ?? '', fetchedAt: job.task.event.detectedAt },
      drift: job.task.event.drift,
      citations: job.task.event.citations,
    } : null,
  };

  let outcome: FixRunResult;
  try {
    outcome = await runFix(args, input.fetcher ?? httpFetcher);
  } catch (error) {
    return failedResult(job.jobId, startedAt, `runner crashed: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!outcome.report) {
    return failedResult(job.jobId, startedAt, outcome.reason || `remediation produced no report (exit ${outcome.code})`);
  }

  const report = outcome.report;
  const changedFiles = nonArtifact(report.changedFiles);
  const patch = await capturePatch(checkout, changedFiles).catch(() => '');
  const files: { path: string; content: string }[] = [];
  for (const path of changedFiles) {
    try {
      const content = await readFile(join(checkout, path), 'utf8');
      files.push({ path, content });
    } catch {
      // deleted files are represented by patch only
    }
  }

  let branch: string | null = null;
  let prUrl: string | null = null;
  if (report.proven) {
    const packaged = await packageBranch(checkout, report, base, env);
    if (packaged) {
      branch = packaged.branch;
      // Draft PRs are created by the backend with GitHub App installation
      // credentials. The runner must not use its own GITHUB_TOKEN to touch
      // customer repositories.
      prUrl = null;
    }
  }

  const status: RunnerResult['status'] = report.proven ? 'succeeded' : 'not_proven';
  return {
    version: 1,
    jobId: job.jobId,
    status,
    reason: report.proven ? null : 'proof gates did not pass',
    report,
    branch,
    patch,
    changedFiles,
    files,
    prUrl,
    startedAt,
    finishedAt: new Date(now()).toISOString(),
  };
}

/** Runs a job and posts the signed result to the server's callback URL. */
export async function runJobAndNotify(input: RunJobAndNotifyInput): Promise<RunJobAndNotifyOutcome> {
  const result = await runJob(input);
  const callback = await sendRunnerCallback({
    url: input.job.callback.url,
    jobToken: input.job.jobToken,
    jobId: input.job.jobId,
    result,
    fetchImpl: input.fetchImpl,
  });
  return { result, callback };
}
