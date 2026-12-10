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
import { impactedSourceFiles, isTestFile, runCommand, runGates } from './gateRun.ts';

const exec = promisify(execFile);

export interface FixArgs extends ObserveArgs {
  agent: string | null;
  base: string | null;
  test: string;
  maxRounds: number;
  allowDirty: boolean;
  prepareOnly: boolean;
}

export interface FixRunResult {
  code: 0 | 1 | 2;
  report: RemediationReport | null;
  packetPath: string | null;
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

function runAgent(repo: string, agentCmd: string, prompt: string, quiet: boolean): Promise<number | null> {
  const command = `${agentCmd} ${shellQuote(prompt)}`;
  return runCommand(repo, command, quiet);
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

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith('NODE_TEST')) continue;
    env[key] = value;
  }
  return env;
}

async function runTestCapture(repo: string, command: string): Promise<{ exit: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: repo, shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv() });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
    child.on('error', () => resolve({ exit: null, output }));
    child.on('exit', (code, signal) => resolve({ exit: signal === null ? code : null, output }));
  });
}

export async function runFix(args: FixArgs, fetcher: Fetcher = httpFetcher): Promise<FixRunResult> {
  const cleanErr = await ensureClean(args.repo, args.allowDirty);
  if (cleanErr) {
    console.error(cleanErr);
    return { code: 2, report: null, packetPath: null };
  }

  const drift = await gatherDrift(args, fetcher);
  if (!drift.ok) {
    console.error(drift.error);
    return { code: 2, report: null, packetPath: null };
  }
  const { impacts, bodies, contracts } = drift.context;
  if (impacts.length === 0) {
    console.error(noImpactsError(drift.context));
    return { code: 2, report: null, packetPath: null };
  }

  if (!args.prepareOnly && !args.base) {
    console.error('usage: node src/fix.ts <repo> --agent <cmd> --base <rev> [--test <cmd>]');
    return { code: 2, report: null, packetPath: null };
  }
  const base = args.base ?? '';

  // Preflight: suite must be green before agent touches anything.
  if (!args.prepareOnly) {
    const pre = await runTestCapture(args.repo, args.test);
    if (pre.exit !== 0) {
      console.error('test suite is not green before the agent run; fix the baseline first');
      console.error(tail(pre.output, 40));
      return { code: 2, report: null, packetPath: null };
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
    console.error('missing --agent <cmd> (or use --prepare to only write the packet)');
    return { code: 2, report: null, packetPath };
  }

  const rounds: RoundResult[] = [];
  let feedbackPath: string | null = null;
  let proof: ProofReport | null = null;

  for (let round = 1; round <= args.maxRounds; round += 1) {
    if (!args.quiet) console.log(`\n=== round ${round}/${args.maxRounds} ===`);
    const prompt = buildAgentPrompt(join('.driftlock', 'packet.md'), feedbackPath);
    const agentExit = await runAgent(args.repo, args.agent, prompt, args.quiet);
    if (!args.quiet) console.log(`agent exit: ${agentExit ?? 'signal'}`);

    const testRun = await runTestCapture(args.repo, args.test);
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

  return { code: report.proven ? 0 : 1, report, packetPath };
}
