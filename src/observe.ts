#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { DriftEvent, WatchSource } from './observer/types.ts';
import { emptyBaseline, parseBaseline, serializeBaseline } from './observer/baseline.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { observe } from './observer/observe.ts';
import { inferSource, parseWatchFile, sourcesFromInventory } from './observer/sources.ts';
import type { Inventory } from './types.ts';

interface CliArgs {
  repo: string;
  watch: WatchSource[];
  baselinePath: string;
  outDir: string | null;
  update: boolean;
  quiet: boolean;
}

function parseArgs(argv: readonly string[]): CliArgs {
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const repo = resolve(positional[0] ?? '.');
  const watch: WatchSource[] = [];
  for (const arg of argv) {
    if (arg.startsWith('--watch=')) watch.push(inferSource(arg.slice(8)));
  }
  const baselineIndex = argv.indexOf('--baseline');
  const baselineValue = argv[baselineIndex + 1];
  const outIndex = argv.indexOf('--out');
  const outValue = argv[outIndex + 1];

  return {
    repo,
    watch,
    baselinePath: baselineIndex >= 0 && baselineValue && !baselineValue.startsWith('--')
      ? resolve(baselineValue)
      : join(repo, '.driftlock', 'baseline.json'),
    outDir: outIndex >= 0 && outValue && !outValue.startsWith('--')
      ? resolve(outValue)
      : null,
    update: argv.includes('--update'),
    quiet: argv.includes('--quiet'),
  };
}

async function readIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function loadInventory(repo: string): Promise<Inventory | null> {
  const text = await readIfPresent(join(repo, '.driftlock', 'inventory.json'));
  if (!text) return null;
  try {
    return JSON.parse(text) as Inventory;
  } catch {
    return null;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const driftDir = join(args.repo, '.driftlock');

  const inventory = await loadInventory(args.repo);
  const fromFile = parseWatchFile(await readIfPresent(join(driftDir, 'watch.json')));
  const sources = dedupe([
    ...args.watch,
    ...fromFile,
    ...(inventory ? sourcesFromInventory(inventory) : []),
  ]);

  if (sources.length === 0) {
    console.error('no sources to watch: run `node src/cli.ts <repo> --out .driftlock` first,');
    console.error('or add .driftlock/watch.json, or pass --watch=<url>');
    return 2;
  }

  const baseline = parseBaseline(await readIfPresent(args.baselinePath));
  const result = await observe(sources, baseline, httpFetcher);

  if (result.established.length > 0 && !args.quiet) {
    console.log(`baseline established for ${result.established.length} source(s)`);
  }
  if (result.unchanged.length > 0 && !args.quiet) {
    console.log(`unchanged: ${result.unchanged.length}`);
  }
  for (const event of sortEvents(result.events)) {
    if (!args.quiet) console.log(format(event));
  }

  if (args.update) {
    await mkdir(join(args.baselinePath, '..'), { recursive: true });
    await writeFile(args.baselinePath, serializeBaseline(result.next), 'utf8');
    if (!args.quiet) console.log(`wrote ${args.baselinePath}`);
  }

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'drift.json');
    await writeFile(path, `${JSON.stringify(result.events, null, 2)}\n`, 'utf8');
    if (!args.quiet) console.log(`wrote ${path}`);
  }

  const breaking = result.events.filter((event) => event.kind === 'breaking').length;
  if (!args.quiet) {
    console.log('');
    console.log(`${result.events.length} event(s), ${breaking} breaking`);
  }
  return breaking > 0 ? 1 : 0;
}

function dedupe(sources: readonly WatchSource[]): WatchSource[] {
  const seen = new Set<string>();
  const out: WatchSource[] = [];
  for (const source of sources) {
    if (seen.has(source.id)) continue;
    seen.add(source.id);
    out.push(source);
  }
  return out;
}

function sortEvents(events: readonly DriftEvent[]): DriftEvent[] {
  const order = { breaking: 0, warning: 1, info: 2 };
  return [...events].sort((a, b) => order[a.kind] - order[b.kind]);
}

function format(event: DriftEvent): string {
  const delta = event.before || event.after
    ? ` [${event.before ?? 'none'} -> ${event.after ?? 'none'}]`
    : '';
  return `${event.kind.toUpperCase().padEnd(8)} ${event.source} ${event.path}: ${event.detail}${delta}`;
}

process.exitCode = await main(process.argv.slice(2));
