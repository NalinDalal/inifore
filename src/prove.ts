#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import type { ObserveArgs } from './observer/args.ts';
import { parseObserveArgs } from './observer/args.ts';
import { bodiesOf, parseBaseline } from './observer/baseline.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { observe } from './observer/observe.ts';
import { matchImpacts } from './contract/match.ts';
import { collectSources, loadContracts, readIfPresent } from './store.ts';
import { captureContracts, providerImports } from './contract/capture.ts';
import { walk } from './walk.ts';
import { checkConformance, evaluateProof } from './agent/prove.ts';
import type { ProofReport } from './agent/prove.ts';
import type { Contract } from './contract/types.ts';

const exec = promisify(execFile);

interface ProveArgs extends ObserveArgs {
  base: string | null;
  test: string;
}

interface Saved {
  path: string;
  content: string;
}

/**
 * Proves a fix three ways: the same tests must fail with the impacted
 * source files reverted to `--base` (red), pass with the fix restored
 * (green), and every read the fixed code still makes under an impacted
 * path must exist in the new spec (conformance). Exits 0 only when all
 * three gates hold, 1 when a gate fails, 2 when proof cannot run.
 */
async function main(argv: readonly string[]): Promise<number> {
  const args = parseProveArgs(argv);
  if (!args.base) {
    console.error('usage: node src/prove.ts <repo> --base <rev> [--test <cmd>]');
    return 2;
  }
  const base = args.base;

  const sources = await collectSources(args.repo, args.watch);
  if (sources.length === 0) {
    console.error('no sources to watch: run `node src/cli.ts <repo> --out .driftlock` first,');
    console.error('or add .driftlock/watch.json, or pass --watch=<url>');
    return 2;
  }

  const baseline = parseBaseline(await readIfPresent(args.baselinePath));
  const result = await observe(sources, baseline, httpFetcher);
  const impacts = matchImpacts(await loadContracts(args.contractsPath), result.events);
  if (impacts.length === 0) {
    const unreachable = result.events
      .filter((event) => event.detail === 'fetch failed, source not checked')
      .map((event) => event.source);
    if (unreachable.length > 0) {
      console.error(`cannot prove, source(s) unreachable: ${unreachable.join(', ')}`);
      return 2;
    }
    console.error('no impacts to prove: the baseline may already include the new spec,');
    console.error('or contracts are missing — observe against the pre-change baseline first');
    return 2;
  }

  let top: string;
  try {
    top = (await git(args.repo, ['rev-parse', '--show-toplevel'])).trim();
    await git(args.repo, ['rev-parse', '--verify', `${base}^{commit}`]);
  } catch (error) {
    console.error(`not a git repository or unknown base ${base}: ${messageOf(error)}`);
    return 2;
  }

  const files = [...new Set(impacts.map((impact) => impact.contract.file))]
    .filter((file) => !isTestFile(file));
  if (files.length === 0) {
    console.error('every impacted file is a test — the suite is the fixed instrument');
    console.error('of this proof, so there is nothing to revert for the red gate');
    return 2;
  }

  if (!args.quiet) {
    console.log(`PROOF base ${base} — tests: ${args.test}`);
    console.log(`${impacts.length} impact(s) across ${files.length} file(s)`);
  }

  let redExit: number | null = null;
  let greenExit: number | null = null;
  let saved: Saved[] = [];
  try {
    saved = await readWorkingTree(args.repo, files);
    await writeAll(await readAtRevision(args.repo, top, base, files));
    if (!args.quiet) {
      console.log('');
      console.log(`--- red: ${files.join(', ')} reverted to ${base} ---`);
    }
    redExit = await runCommand(args.repo, args.test, args.quiet);
    if (!args.quiet) console.log(`--- red: exit ${redExit ?? 'signal'} ---`);
  } catch (error) {
    console.error(`cannot run the red gate at ${base}: ${messageOf(error)}`);
    return 2;
  } finally {
    await writeAll(saved);
  }

  if (!args.quiet) {
    console.log('');
    console.log('--- green: working tree restored ---');
  }
  greenExit = await runCommand(args.repo, args.test, args.quiet);
  if (!args.quiet) console.log(`--- green: exit ${greenExit ?? 'signal'} ---`);

  const violations = checkConformance(
    impacts,
    await captureCurrent(args.repo),
    bodiesOf(result.next),
  );
  const report = evaluateProof({ base, redExit, greenExit, violations });

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'proof.json');
    const payload = JSON.stringify(
      { base, test: args.test, redExit, greenExit, ...report },
      null,
      2,
    );
    await writeFile(path, `${payload}\n`, 'utf8');
    if (!args.quiet) console.log(`wrote ${path}`);
  }

  if (!args.quiet) printReport(report);
  return report.proven ? 0 : 1;
}

function printReport(report: ProofReport): void {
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

function parseProveArgs(argv: readonly string[]): ProveArgs {
  const base = takeFlag(argv, 'base');
  const test = takeFlag(base.rest, 'test');
  return {
    ...parseObserveArgs(test.rest),
    base: base.value,
    test: test.value ?? 'npm test',
  };
}

/** Reads `--name value` or `--name=value`, removing it from the rest. */
function takeFlag(
  argv: readonly string[],
  name: string,
): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        i += 1;
      }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) {
      value = arg.slice(name.length + 3);
      continue;
    }
    rest.push(arg);
  }
  return { value, rest };
}

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], {
    cwd: repo,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

async function readWorkingTree(
  repo: string,
  files: readonly string[],
): Promise<Saved[]> {
  const out: Saved[] = [];
  for (const file of files) {
    const path = join(repo, file);
    out.push({ path, content: await readFile(path, 'utf8') });
  }
  return out;
}

/** Contents of the same files at `revision`, paths git understands. */
async function readAtRevision(
  repo: string,
  top: string,
  revision: string,
  files: readonly string[],
): Promise<Saved[]> {
  const out: Saved[] = [];
  for (const file of files) {
    const gitRelative = relative(top, join(repo, file)).split(sep).join('/');
    const content = await git(repo, ['show', `${revision}:${gitRelative}`]);
    out.push({ path: join(repo, file), content });
  }
  return out;
}

async function writeAll(entries: readonly Saved[]): Promise<void> {
  for (const entry of entries) await writeFile(entry.path, entry.content, 'utf8');
}

/** Re-captures what the fixed code expects, straight from the working tree. */
async function captureCurrent(repo: string): Promise<Contract[]> {
  const contracts: Contract[] = [];
  for (const file of await walk(repo)) {
    contracts.push(...captureContracts(file, providerImports(file)));
  }
  return contracts;
}

function runCommand(
  cwd: string,
  command: string,
  quiet: boolean,
): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, stdio: quiet ? 'ignore' : 'inherit' });
    child.on('error', () => resolve(null));
    child.on('exit', (code, signal) => resolve(signal === null ? code : null));
  });
}

/** Tests are the instrument of the A/B, never the subject of it. */
function isTestFile(file: string): boolean {
  const parts = file.split(/[\\/]/);
  const name = parts[parts.length - 1] ?? '';
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name)) return true;
  if (/_test\.\w+$/.test(name)) return true;
  return parts.some((part) => part === 'test' || part === 'tests' || part === '__tests__');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

process.exitCode = await main(process.argv.slice(2));
