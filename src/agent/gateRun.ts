import { execFile, spawn } from 'node:child_process';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { captureContracts, providerImports } from '../contract/capture.ts';
import { walk } from '../walk.ts';
import { checkConformance, evaluateProof } from './prove.ts';
import type { ProofReport } from './prove.ts';
import type { Contract, Impact } from '../contract/types.ts';
import { sanitizeEnv } from '../security/config.ts';
import { parseAgentCmd } from '../agent/invoke.ts';

const exec = promisify(execFile);

interface Saved {
  path: string;
  content: string;
  exists: boolean;
}

export interface GateRunOptions {
  repo: string;
  base: string;
  test: string;
  impacts: readonly Impact[];
  bodies: Readonly<Record<string, string>>;
  quiet?: boolean;
  // Explicitly skip the preflight configuration check (tests only).
  skipConfigGate?: boolean;
  /** Explicit files to revert for the red gate (agentic localization case). */
  targetFiles?: readonly string[];
}

export type GateRunResult =
  | { ok: true; report: ProofReport; redExit: number | null; greenExit: number | null }
  | { ok: false; error: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], {
    cwd: repo,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

export async function resolveBase(repo: string, base: string): Promise<{ top: string } | { error: string }> {
  try {
    const top = (await git(repo, ['rev-parse', '--show-toplevel'])).trim();
    await git(repo, ['rev-parse', '--verify', `${base}^{commit}`]);
    const realTop = await realpath(top).catch(() => top);
    return { top: realTop };
  } catch (error) {
    return { error: `not a git repository or unknown base ${base}: ${messageOf(error)}` };
  }
}

async function readWorkingTree(repo: string, files: readonly string[]): Promise<Saved[]> {
  const out: Saved[] = [];
  for (const file of files) {
    const path = join(repo, file);
    try {
      out.push({ path, content: await readFile(path, 'utf8'), exists: true });
    } catch {
      out.push({ path, content: '', exists: false });
    }
  }
  return out;
}

async function readAtRevision(
  repo: string,
  top: string,
  revision: string,
  files: readonly string[],
): Promise<Saved[]> {
  const out: Saved[] = [];
  for (const file of files) {
    const abs = join(repo, file);
    const realAbs = await realpath(abs).catch(() => abs);
    const gitRelative = relative(top, realAbs).split(sep).join('/');
    try {
      const content = await git(repo, ['show', `${revision}:${gitRelative}`]);
      out.push({ path: abs, content, exists: true });
    } catch {
      // File did not exist at base (new file) — red gate removes it.
      out.push({ path: abs, content: '', exists: false });
    }
  }
  return out;
}

async function writeAll(entries: readonly Saved[]): Promise<void> {
  for (const entry of entries) {
    if (entry.exists) {
      await writeFile(entry.path, entry.content, 'utf8');
    } else {
      await rm(entry.path, { force: true });
    }
  }
}

export async function captureCurrent(repo: string): Promise<Contract[]> {
  const contracts: Contract[] = [];
  for (const file of await walk(repo)) {
    contracts.push(...captureContracts(file, providerImports(file)));
  }
  return contracts;
}

export function runCommand(
  cwd: string,
  command: string,
  quiet: boolean,
): Promise<number | null> {
  const parsed = parseAgentCmd(command);
  const env = sanitizeEnv();
  return new Promise((resolve) => {
    const child = spawn(parsed.executable, parsed.args, {
      cwd,
      shell: false, // P0: no shell injection
      stdio: quiet ? 'ignore' : 'inherit',
      env,
    });
    child.on('error', () => resolve(null));
    child.on('exit', (code, signal) => resolve(signal === null ? code : null));
  });
}

export interface CommandCaptureResult {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
  error: string | null;
}

function redactOutput(text: string): string {
  return text
    .replace(/(gh[pousr]_[A-Za-z0-9_]+)/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/(sk-[A-Za-z0-9_-]{10,})/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(AIza[0-9A-Za-z\-_]{10,})/g, '[REDACTED_KEY]');
}

export function runCommandCapture(
  cwd: string,
  command: string,
  opts: { timeoutMs?: number; maxOutput?: number; extraArgs?: readonly string[]; signal?: AbortSignal } = {},
): Promise<CommandCaptureResult> {
  const parsed = parseAgentCmd(command);
  const env = sanitizeEnv();
  const maxOutput = opts.maxOutput ?? 8000;
  const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
  const started = Date.now();
  return new Promise((resolve) => {
    if (opts.signal?.aborted) {
      resolve({ exitCode: null, timedOut: false, durationMs: 0, output: '', error: 'cancelled' });
      return;
    }
    const child = spawn(parsed.executable, [...parsed.args, ...(opts.extraArgs ?? [])], {
      cwd,
      shell: false, // P0: no shell injection
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let out = '';
    let timedOut = false;
    let cancelled = false;
    const push = (chunk: Buffer | string) => {
      if (out.length >= maxOutput) return;
      out += String(chunk);
      if (out.length > maxOutput) out = out.slice(0, maxOutput) + '\n[truncated]';
    };
    child.stdout?.on('data', push);
    child.stderr?.on('data', push);
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000).unref?.();
    }, timeoutMs);
    const onAbort = () => {
      cancelled = true;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000).unref?.();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode: null, timedOut, durationMs: Date.now() - started, output: redactOutput(out), error: cancelled ? 'cancelled' : err.message });
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode: signal === null ? code : null,
        timedOut,
        durationMs: Date.now() - started,
        output: redactOutput(out),
        error: timedOut ? `timed out after ${timeoutMs}ms` : (cancelled ? 'cancelled' : (signal ? `signal ${signal}` : null)),
      });
    });
  });
}

/** Tests are the instrument of the A/B, never the subject of it. */
export function isTestFile(file: string): boolean {
  const parts = file.split(/[\\/]/);
  const name = parts[parts.length - 1] ?? '';
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name)) return true;
  if (/_test\.\w+$/.test(name)) return true;
  return parts.some((part) => part === 'test' || part === 'tests' || part === '__tests__');
}

export function impactedSourceFiles(impacts: readonly Impact[]): string[] {
  return [...new Set(impacts.map((impact) => impact.contract.file))]
    .filter((file) => !isTestFile(file));
}

export async function listChangedSourceFiles(repo: string): Promise<string[]> {
  try {
    const diff = await git(repo, ['diff', '--name-only', 'HEAD']);
    const untracked = await git(repo, ['ls-files', '--others', '--exclude-standard']);
    return [...diff.split('\n'), ...untracked.split('\n')]
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('.driftlock/'));
  } catch {
    return [];
  }
}

/**
 * Runs the red/green/conformance gates. Always restores reverted files.
 */
async function validateConfiguration(
  repo: string,
  testCommand: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // The commands come from the caller/repository, not from unrelated process
  // env vars: a CLI or web run must work without pre-setting global config.
  try {
    await realpath(repo);
  } catch (e) {
    return { ok: false, error: `Repository directory not accessible: ${repo}: ${messageOf(e)}` };
  }
  const parsed = parseAgentCmd(testCommand);
  if (!parsed.executable) {
    return { ok: false, error: 'test command is empty; provide --test <cmd> or configure DRIFTLOCK_TEST_CMD' };
  }
  return { ok: true };
}

export async function runGates(options: GateRunOptions): Promise<GateRunResult> {
  const { repo, base, test, impacts, bodies, skipConfigGate } = options;
  // P0: Configuration gate — unless explicitly skipped.
  if (!skipConfigGate) {
    const configResult = await validateConfiguration(repo, test);
    if (!configResult.ok) return { ok: false, error: configResult.error };
  }

  const { repo: resolvedRepo, base: resolvedBase, test: resolvedTest, impacts: resolvedImpacts, bodies: resolvedBodies } = options;
  const quiet = options.quiet === true;

  const resolved = await resolveBase(resolvedRepo, resolvedBase);
  if ('error' in resolved) return { ok: false, error: resolved.error };

  const explicit = (options.targetFiles ?? []).filter((file) => !isTestFile(file));
  const fromImpacts = impactedSourceFiles(impacts);
  let files = [...new Set([...explicit, ...fromImpacts])];
  if (files.length === 0) {
    files = (await listChangedSourceFiles(repo)).filter((file) => !isTestFile(file));
  }
  if (files.length === 0) {
    return {
      ok: false,
      error: 'no changed source files to revert for the red gate (only tests or no changes detected)',
    };
  }

  if (!quiet) {
    console.log(`PROOF base ${base} — tests: ${test}`);
    console.log(`${impacts.length} deterministic impact(s), ${files.length} source file(s) for red gate`);
  }

  let redExit: number | null = null;
  let saved: Saved[] = [];
  try {
    saved = await readWorkingTree(repo, files);
    await writeAll(await readAtRevision(repo, resolved.top, base, files));
    if (!quiet) {
      console.log('');
      console.log(`--- red: ${files.join(', ')} reverted to ${base} ---`);
    }
    redExit = await runCommand(repo, test, quiet);
    if (!quiet) console.log(`--- red: exit ${redExit ?? 'signal'} ---`);
  } catch (error) {
    return { ok: false, error: `cannot run the red gate at ${base}: ${messageOf(error)}` };
  } finally {
    await writeAll(saved);
  }

  if (!quiet) {
    console.log('');
    console.log('--- green: working tree restored ---');
  }
  const greenExit = await runCommand(repo, test, quiet);
  if (!quiet) console.log(`--- green: exit ${greenExit ?? 'signal'} ---`);

  const schemaImpacts = impacts.filter((impact) => impact.event.category === 'schema');
  const canCheckConformance = schemaImpacts.length > 0 && Object.keys(bodies).length > 0;
  const violations = canCheckConformance ? checkConformance(impacts, await captureCurrent(repo), bodies) : [];
  const report = evaluateProof({ base, redExit, greenExit, violations });
  if (!canCheckConformance) {
    const conf = report.gates.find((gate) => gate.name === 'conformance');
    if (conf) {
      conf.passed = true;
      conf.detail = schemaImpacts.length === 0
        ? 'no deterministic schema impacts to statically compare (agent-localized fix; red/green gates still required)'
        : 'no spec bodies available for conformance comparison';
    }
    report.proven = report.gates.every((gate) => gate.passed);
  }
  return { ok: true, report, redExit, greenExit };
}

export function printProofReport(report: ProofReport): void {
  console.log('');
  for (const gate of report.gates) {
    console.log(`${gate.passed ? 'PASS' : 'FAIL'} ${gate.name.padEnd(11)} ${gate.detail}`);
  }
  const passed = report.gates.filter((gate) => gate.passed).length;
  console.log('');
  console.log(report.proven
    ? `PROVEN (${passed}/${report.gates.length} gates)`
    : `NOT PROVEN (${passed}/${report.gates.length} gates)`);
}
