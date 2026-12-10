#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ObserveArgs } from './observer/args.ts';
import { parseObserveArgs } from './observer/args.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { gatherDrift } from './agent/gather.ts';
import { printProofReport, runGates } from './agent/gateRun.ts';

interface ProveArgs extends ObserveArgs {
  base: string | null;
  test: string;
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

  const drift = await gatherDrift(args, httpFetcher);
  if (!drift.ok) {
    console.error(drift.error);
    return drift.code;
  }
  const { impacts, bodies, unreachable } = drift.context;
  if (impacts.length === 0) {
    if (unreachable.length > 0) {
      console.error(`cannot prove, source(s) unreachable: ${unreachable.join(', ')}`);
      return 2;
    }
    console.error('no impacts to prove: the baseline may already include the new spec,');
    console.error('or contracts are missing — observe against the pre-change baseline first');
    return 2;
  }

  const run = await runGates({
    repo: args.repo,
    base: args.base,
    test: args.test,
    impacts,
    bodies,
    quiet: args.quiet,
  });
  if (!run.ok) {
    console.error(run.error);
    return 2;
  }

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'proof.json');
    const payload = JSON.stringify(
      { base: args.base, test: args.test, redExit: run.redExit, greenExit: run.greenExit, ...run.report },
      null,
      2,
    );
    await writeFile(path, `${payload}\n`, 'utf8');
    if (!args.quiet) console.log(`wrote ${path}`);
  }

  if (!args.quiet) printProofReport(run.report);
  return run.report.proven ? 0 : 1;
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

process.exitCode = await main(process.argv.slice(2));
