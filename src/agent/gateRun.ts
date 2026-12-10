import { execFile, spawn } from 'node:child_process';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { captureContracts, providerImports } from '../contract/capture.ts';
import { walk } from '../walk.ts';
import { checkConformance, evaluateProof } from './prove.ts';
import type { ProofReport } from './prove.ts';
import type { Contract, Impact } from '../contract/types.ts';

const exec = promisify(execFile);

interface Saved {
  path: string;
  content: string;
}

export interface GateRunOptions {
  repo: string;
  base: string;
  test: string;
  impacts: readonly Impact[];
  bodies: Readonly<Record<string, string>>;
  quiet?: boolean;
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
    out.push({ path, content: await readFile(path, 'utf8') });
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
    const content = await git(repo, ['show', `${revision}:${gitRelative}`]);
    out.push({ path: abs, content });
  }
  return out;
}

async function writeAll(entries: readonly Saved[]): Promise<void> {
  for (const entry of entries) await writeFile(entry.path, entry.content, 'utf8');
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
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith('NODE_TEST')) continue;
    env[key] = value;
  }
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, stdio: quiet ? 'ignore' : 'inherit', env });
    child.on('error', () => resolve(null));
    child.on('exit', (code, signal) => resolve(signal === null ? code : null));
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

/**
 * Runs the red/green/conformance gates. Always restores reverted files.
 */
export async function runGates(options: GateRunOptions): Promise<GateRunResult> {
  const { repo, base, test, impacts, bodies } = options;
  const quiet = options.quiet === true;

  const resolved = await resolveBase(repo, base);
  if ('error' in resolved) return { ok: false, error: resolved.error };

  const files = impactedSourceFiles(impacts);
  if (files.length === 0) {
    return {
      ok: false,
      error: 'every impacted file is a test — the suite is the fixed instrument\nof this proof, so there is nothing to revert for the red gate',
    };
  }

  if (!quiet) {
    console.log(`PROOF base ${base} — tests: ${test}`);
    console.log(`${impacts.length} impact(s) across ${files.length} file(s)`);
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

  const violations = checkConformance(impacts, await captureCurrent(repo), bodies);
  const report = evaluateProof({ base, redExit, greenExit, violations });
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
