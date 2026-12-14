import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { httpFetcher } from '../observer/fetchSource.ts';
import type { Fetcher } from '../observer/types.ts';
import type { ObserveArgs } from '../observer/args.ts';
import type { ProofReport } from './prove.ts';
import { gatherDrift, noImpactsError } from './gather.ts';
import { buildPacket, renderPacket, extractTestTitles as extractTitlesFromSource } from './packet.ts';
import { assessTestIntegrity, buildReport, formatReport } from './loop.ts';
import type { RemediationReport, RoundResult } from './loop.ts';
import { impactedSourceFiles, isTestFile, runCommand, runCommandCapture, runGates } from './gateRun.ts';
import { sanitizeEnv } from '../security/config.ts';
import { parseAgentCmd } from '../agent/invoke.ts';

const exec = promisify(execFile);

export interface CommandEvent {
  type: 'command.started' | 'command.finished';
  command: string;
  cwd: string;
  round?: number;
  exitCode?: number | null;
  durationMs?: number;
  output?: string;
  timedOut?: boolean;
}

export interface FixArgs extends ObserveArgs {
  agent: string | null;
  base: string | null;
  test: string;
  maxRounds: number;
  allowDirty: boolean;
  prepareOnly: boolean;
  timeoutMs?: number;
  onCommand?: (event: CommandEvent) => void;
}

export interface FixRunResult {
  code: 0 | 1 | 2;
  report: RemediationReport | null;
  packetPath: string | null;
  /** Why nothing ran. Empty when the pipeline produced a report. */
  reason: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function ensureClean(repo: string, allowDirty: boolean): Promise<string | null> {
  if (allowDirty) return null;
  try {
    const out = (await git(repo, ['status', '--porcelain'])).trim();
    if (out.length === 0) return null;
    return 'working tree is not clean (commit/stash changes first, or pass --allow-dirty)';
  } catch (error) {
    return `not a git repository: ${messageOf(error)}`;
  }
}

async function listChangedFiles(repo: string): Promise<string[]> {
  try {
    const out = await git(repo, ['diff', '--name-only', 'HEAD']);
    const untracked = await git(repo, ['ls-files', '--others', '--exclude-standard']);
    return [...out.split('\n'), ...untracked.split('\n')].map((line) => line.trim()).filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function runAgent(repo: string, agentCmd: string, prompt: string, quiet: boolean, timeoutMs: number | undefined, onCommand: FixArgs['onCommand'], round: number): Promise<number | null> {
  const command = `${agentCmd} ${shellQuote(prompt)}`;
  onCommand?.({ type: 'command.started', command: agentCmd, cwd: repo, round });
  const res = await runCommandCapture(repo, command, { timeoutMs, maxOutput: 8000 });
  onCommand?.({ type: 'command.finished', command: agentCmd, cwd: repo, round, exitCode: res.exitCode, durationMs: res.durationMs, output: res.output, timedOut: res.timedOut });
  if (!quiet && res.output) console.log(res.output);
  return res.exitCode;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function readRepoFiles(repo: string, files: readonly string[]): Promise<{ file: string; content: string }[]> {
  const out: { file: string; content: string }[] = [];
  for (const file of files) {
    const content = await readText(join(repo, file));
    if (content !== null) out.push({ file, content });
  }
  return out;
}

async function collectTestFiles(repo: string): Promise<{ file: string; content: string }[]> {
  // Capture tests by walking git-tracked + untracked files via simple fs walk fallback.
  const { walk } = await import('../walk.ts');
  const files = await walk(repo);
  return files
    .filter((file) => isTestFile(file.path))
    .map((file) => ({ file: file.path, content: file.content }));
}

function buildAgentPrompt(packetPath: string, feedbackPath: string | null): string {
  const base = [
    'You are fixing a real API drift in this repository.',
    `Read and follow the fix packet at ${packetPath}.`,
    'Satisfy every REQUIRED acceptance criterion.',
    'Edit the source code and tests as needed. Do not weaken or delete existing tests.',
    'Run the test command from the packet before finishing.',
    'When done, leave the fixed code in the working tree.',
  ].join(' ');
  if (!feedbackPath) return base;
  return `${base} Previous attempt failed. Read feedback at ${feedbackPath} and fix the remaining issues.`;
}

function tail(text: string, maxLines = 60): string {
  const lines = text.split('\n');
  return lines.slice(Math.max(0, lines.length - maxLines)).join('\n');
}

/** Sanitized environment — only approved variables reach the agent subprocess. */
function secureEnv(): Record<string, string> {
  return sanitizeEnv();
}

async function runTestCapture(repo: string, command: string, timeoutMs?: number): Promise<{ exit: number | null; output: string; durationMs: number; timedOut: boolean }> {
  const started = Date.now();
  const parsed = parseAgentCmd(command);
  return new Promise((resolve) => {
    const child = spawn(parsed.executable, parsed.args, {
      cwd: repo,
      shell: false, // P0: no shell injection
      stdio: ['ignore', 'pipe', 'pipe'],
      env: secureEnv(),
    });
    let output = '';
    let timedOut = false;
    const max = 16000;
    const push = (chunk: Buffer) => {
      if (output.length >= max) return;
      output += chunk.toString('utf8');
      if (output.length > max) output = output.slice(0, max) + '\n[truncated]';
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    const timer = timeoutMs && timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000).unref?.();
    }, timeoutMs) : null;
    child.on('error', () => { if (timer) clearTimeout(timer); resolve({ exit: null, output, durationMs: Date.now() - started, timedOut }); });
    child.on('exit', (code, signal) => { if (timer) clearTimeout(timer); resolve({ exit: signal === null ? code : null, output, durationMs: Date.now() - started, timedOut }); });
  });
}

export async function runFix(args: FixArgs, fetcher: Fetcher = httpFetcher): Promise<FixRunResult> {
  const cleanErr = await ensureClean(args.repo, args.allowDirty);
  if (cleanErr) {
    console.error(cleanErr);
    return { code: 2, report: null, packetPath: null, reason: cleanErr };
  }

  const drift = await gatherDrift(args, fetcher);
  if (!drift.ok) {
    console.error(drift.error);
    return { code: 2, report: null, packetPath: null, reason: drift.error };
  }
  const { impacts, bodies, contracts } = drift.context;
  if (impacts.length === 0) {
    const noImpacts = noImpactsError(drift.context);
    console.error(noImpacts);
    return { code: 2, report: null, packetPath: null, reason: noImpacts };
  }

  if (!args.prepareOnly && !args.base) {
    const usage = 'a base revision is required to prove the fix against the pre-change code';
    console.error('usage: node src/fix.ts <repo> --agent <cmd> --base <rev> [--test <cmd>]');
    return { code: 2, report: null, packetPath: null, reason: usage };
  }
  const base = args.base ?? '';

  // Preflight: record baseline test state. A red baseline is allowed when the
  // drift itself is the reason (the proof gates still decide); we warn but continue.
  let preflightNote: string | null = null;
  if (!args.prepareOnly) {
    const pre = await runTestCapture(args.repo, args.test);
    if (pre.exit !== 0) {
      preflightNote = `test suite was not green before the agent run (exit ${pre.exit ?? 'signal'}); continuing because proof gates will verify the fix`;
      console.error(preflightNote);
      console.error(tail(pre.output, 20));
    }
  }

  const impacted = impactedSourceFiles(impacts);
  const sourceFiles = await readRepoFiles(args.repo, impacted);
  const testFiles = await collectTestFiles(args.repo);
  const beforeTitles = testFiles.flatMap((file) => extractTitlesFromSource(file.content).map((title) => `${file.file}: ${title}`));

  const beforeDirty = new Set(await listChangedFiles(args.repo));
  const packet = buildPacket({
    repo: args.repo,
    testCommand: args.test,
    impacts,
    contracts,
    bodies,
    sourceFiles,
    testFiles,
  });
  const packetDir = join(args.repo, '.driftlock');
  await mkdir(packetDir, { recursive: true });
  const packetPath = join(packetDir, 'packet.md');
  await writeFile(packetPath, `${renderPacket(packet)}\n`, 'utf8');
  const packetJsonPath = join(packetDir, 'packet.json');
  await writeFile(packetJsonPath, `${JSON.stringify(packet, null, 2)}\n`, 'utf8');
  if (!args.quiet) console.log(`wrote ${packetPath}`);

  if (args.prepareOnly) {
    if (!args.quiet) {
      console.log(`Packet ready: ${impacts.length} impact(s), ${sourceFiles.length} source file(s), ${testFiles.length} test file(s)`);
      console.log('Acceptance criteria:');
      for (const c of packet.acceptanceCriteria) console.log(`  [${c.id}] ${c.required ? 'REQUIRED' : 'REVIEW'}`);
    }
    return { code: 0, report: null, packetPath };
  }

  if (!args.agent) {
    const missing = 'no agent command is configured; set DRIFTLOCK_AGENT_CMD on the server';
    console.error('missing --agent <cmd> (or use --prepare to only write the packet)');
    return { code: 2, report: null, packetPath, reason: missing };
  }

  const rounds: RoundResult[] = [];
  let feedbackPath: string | null = null;
  let proof: ProofReport | null = null;

  for (let round = 1; round <= args.maxRounds; round += 1) {
    if (!args.quiet) console.log(`\n=== round ${round}/${args.maxRounds} ===`);
    const prompt = buildAgentPrompt(join('.driftlock', 'packet.md'), feedbackPath);
    const agentExit = await runAgent(args.repo, args.agent, prompt, args.quiet, args.timeoutMs, args.onCommand, round);
    if (!args.quiet) console.log(`agent exit: ${agentExit ?? 'signal'}`);

    args.onCommand?.({ type: 'command.started', command: args.test, cwd: args.repo, round });
    const testRun = await runTestCapture(args.repo, args.test, args.timeoutMs);
    args.onCommand?.({ type: 'command.finished', command: args.test, cwd: args.repo, round, exitCode: testRun.exit, durationMs: testRun.durationMs, output: tail(testRun.output, 40), timedOut: testRun.timedOut });
    if (!args.quiet) console.log(`tests exit: ${testRun.exit ?? 'signal'}`);

    if (testRun.exit !== 0) {
      const note = `tests failed (exit ${testRun.exit ?? 'signal'})`;
      rounds.push({ round, testExit: testRun.exit, proof: null, note });
      const fb = `${note}\n\nTest output tail:\n${tail(testRun.output)}`;
      const fbPath = join(packetDir, 'feedback.txt');
      await writeFile(fbPath, fb, 'utf8');
      feedbackPath = join('.driftlock', 'feedback.txt');
      continue;
    }

    const gateRun = await runGates({
      repo: args.repo,
      base,
      test: args.test,
      impacts,
      bodies,
      quiet: args.quiet,
    });
    if (!gateRun.ok) {
      const note = `proof could not run: ${gateRun.error}`;
      rounds.push({ round, testExit: testRun.exit, proof: null, note });
      const fbPath = join(packetDir, 'feedback.txt');
      await writeFile(fbPath, note, 'utf8');
      feedbackPath = join('.driftlock', 'feedback.txt');
      continue;
    }
    proof = gateRun.report;
    rounds.push({ round, testExit: testRun.exit, proof, note: proof.proven ? 'proven' : 'gates failed' });
    if (proof.proven) break;
    const fb = `Gates failed:\n${proof.gates.map((gate) => `${gate.passed ? 'PASS' : 'FAIL'} ${gate.name}: ${gate.detail}`).join('\n')}`;
    const fbPath = join(packetDir, 'feedback.txt');
    await writeFile(fbPath, fb, 'utf8');
    feedbackPath = join('.driftlock', 'feedback.txt');
  }

  const changedFiles = (await listChangedFiles(args.repo)).filter((file) => !beforeDirty.has(file));
  const afterTestFiles = await collectTestFiles(args.repo);
  const afterTitles = afterTestFiles.flatMap((file) => extractTitlesFromSource(file.content).map((title) => `${file.file}: ${title}`));
  const integrity = assessTestIntegrity(beforeTitles, afterTitles);
  const report = buildReport({ rounds, changedFiles, integrity, proof, hadTypecheck: false, ranLiveIntegration: false });

  const outDir = args.outDir ?? packetDir;
  await mkdir(outDir, { recursive: true });
  const reportPath = join(outDir, 'remediation.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  if (!args.quiet) {
    console.log('');
    console.log(formatReport(report));
    console.log(`wrote ${reportPath}`);
  }

  return { code: report.proven ? 0 : 1, report, packetPath, reason: '' };
}
