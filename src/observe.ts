#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { DriftEvent } from './observer/types.ts';
import type { Impact } from './contract/types.ts';
import { emptyBaseline, parseBaseline, serializeBaseline } from './observer/baseline.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { observe } from './observer/observe.ts';
import { parseObserveArgs } from './observer/args.ts';
import { matchImpacts } from './contract/match.ts';
import { collectSources, loadContracts, readIfPresent, openDatabase } from './store.ts';

async function main(argv: readonly string[]): Promise<number> {
  const args = parseObserveArgs(argv);
  const driftDir = join(args.repo, '.driftlock');

  // Open database to check for persisted local specifications from the sync pipeline.
  // The sync pipeline creates .driftlock/repo-sources.db; fall back gracefully if absent.
  const dbPath = resolve(args.repo, '.driftlock', 'repo-sources.db');
  const db = dbPath && dbPath !== '.' ? openDatabase(dbPath) : null;

  const sources = await collectSources(args.repo, args.watch, { watchOnly: args.watchOnly }, db);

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
  return `IMPACT   ${impact.contract.file}:${impact.field.line} reads .${impact.field.path}`
    + ` [${impact.confidence}] <- ${impact.event.path}`;
}

process.exitCode = await main(process.argv.slice(2));
