#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Contract, Impact } from './contract/types.ts';
import { matchImpacts } from './contract/match.ts';
import type { DriftEvent, WatchSource } from './observer/types.ts';
import { emptyBaseline, parseBaseline, serializeBaseline } from './observer/baseline.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { observe } from './observer/observe.ts';
import { inferSource, parseWatchFile, sourcesFromProviders } from './observer/sources.ts';
import type { ProviderUsage } from './types.ts';

interface CliArgs {
  repo: string;
  watch: WatchSource[];
  baselinePath: string;
  contractsPath: string;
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
  const contractsIndex = argv.indexOf('--contracts');
  const contractsValue = argv[contractsIndex + 1];
  const outIndex = argv.indexOf('--out');
  const outValue = argv[outIndex + 1];

  return {
    repo,
    watch,
    baselinePath: baselineIndex >= 0 && baselineValue && !baselineValue.startsWith('--')
      ? resolve(baselineValue)
      : join(repo, '.driftlock', 'baseline.json'),
    contractsPath: contractsIndex >= 0 && contractsValue && !contractsValue.startsWith('--')
      ? resolve(contractsValue)
      : join(repo, '.driftlock', 'contracts.json'),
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

async function loadProviders(repo: string): Promise<ProviderUsage[]> {
  const text = await readIfPresent(join(repo, '.driftlock', 'inventory.json'));
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || !('providers' in parsed)) {
      return [];
    }
    const providers = parsed.providers;
    if (!Array.isArray(providers)) return [];
    return providers.filter(isProviderUsage);
  } catch {
    return [];
  }
}

function isProviderUsage(value: unknown): value is ProviderUsage {
  if (typeof value !== 'object' || value === null) return false;
  if (!('name' in value) || typeof value.name !== 'string') return false;
  if (!('findings' in value) || !Array.isArray(value.findings)) return false;
  return true;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const driftDir = join(args.repo, '.driftlock');

  const providers = await loadProviders(args.repo);
  const fromFile = parseWatchFile(await readIfPresent(join(driftDir, 'watch.json')));
  const sources = dedupe([
    ...args.watch,
    ...fromFile,
    ...sourcesFromProviders(providers),
  ]);

  if (sources.length === 0) {
    console.error('no sources to watch: run `node src/cli.ts <repo> --out .driftlock` first,');
    console.error('or add .driftlock/watch.json, or pass --watch=<url>');
    return 2;
  }

  const baseline = parseBaseline(await readIfPresent(args.baselinePath));
  const result = await observe(sources, baseline, httpFetcher);
  const impacts = matchImpacts(await loadContracts(args.contractsPath), result.events);

  if (result.established.length > 0 && !args.quiet) {
    console.log(`baseline established for ${result.established.length} source(s)`);
  }
  if (result.unchanged.length > 0 && !args.quiet) {
    console.log(`unchanged: ${result.unchanged.length}`);
  }
  for (const event of sortEvents(result.events)) {
    if (!args.quiet) console.log(format(event));
  }
  for (const impact of impacts) {
    if (!args.quiet) console.log(formatImpact(impact));
  }

  if (args.update) {
    await mkdir(join(args.baselinePath, '..'), { recursive: true });
    await writeFile(args.baselinePath, serializeBaseline(result.next), 'utf8');
    if (!args.quiet) console.log(`wrote ${args.baselinePath}`);
  }

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'drift.json');
    const payload = JSON.stringify({ events: result.events, impacts }, null, 2);
    await writeFile(path, `${payload}\n`, 'utf8');
    if (!args.quiet) console.log(`wrote ${path}`);
  }

  const breaking = result.events.filter((event) => event.kind === 'breaking').length;
  if (!args.quiet) {
    console.log('');
    console.log(`${result.events.length} event(s), ${breaking} breaking, ${impacts.length} impact(s)`);
  }
  return breaking > 0 ? 1 : 0;
}

async function loadContracts(path: string): Promise<Contract[]> {
  const text = await readIfPresent(path);
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || !('contracts' in parsed)) {
      return [];
    }
    const contracts = parsed.contracts;
    if (!Array.isArray(contracts)) return [];
    return contracts.filter(isContract);
  } catch {
    return [];
  }
}

function isContract(value: unknown): value is Contract {
  if (typeof value !== 'object' || value === null) return false;
  if (!('file' in value) || typeof value.file !== 'string') return false;
  if (!('line' in value) || typeof value.line !== 'number') return false;
  if (!('fields' in value) || !Array.isArray(value.fields)) return false;
  return true;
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

function formatImpact(impact: Impact): string {
  return `IMPACT   ${impact.contract.file}:${impact.contract.line} reads .${impact.field.path}`
    + ` [${impact.confidence}] <- ${impact.event.path}`;
}

process.exitCode = await main(process.argv.slice(2));
