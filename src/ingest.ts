#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { httpFetcher } from './observer/fetchSource.ts';
import { ingest, ingestManual } from './observer/ingest.ts';
import { registryForProviders, registryProviders } from './observer/registry.ts';
import { emptyIngestState, parseIngestState, serializeIngestState } from './observer/evidence.ts';
import type { NormalizedChangeEvent, SourceKind, SignalKind } from './observer/types.ts';

interface Args {
  cwd: string;
  providers: string[];
  all: boolean;
  statePath: string;
  eventsPath: string;
  manualPath: string | null;
  quiet: boolean;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  await mkdir(join(args.statePath, '..'), { recursive: true });

  const state = parseIngestState(await readIfPresent(args.statePath));
  const existingEvents = await readEvents(args.eventsPath);

  if (args.manualPath) {
    const manual = JSON.parse(await readFile(args.manualPath, 'utf8')) as Record<string, unknown>;
    const input = {
      provider: asString(manual.provider, 'unknown'),
      sourceId: asString(manual.sourceId, asString(manual.id, 'manual')),
      url: asString(manual.url, asString(manual.sourceId, 'manual://payload')),
      kind: asKind(manual.kind),
      signal: asSignal(manual.signal),
      body: typeof manual.body === 'string' ? manual.body : JSON.stringify(manual.body ?? manual, null, 2),
      fetchedAt: asString(manual.fetchedAt, new Date().toISOString()),
    };
    const result = ingestManual(state, input);
    await writeFile(args.statePath, serializeIngestState(result.state), 'utf8');
    const events = result.event ? mergeEvents(existingEvents, [result.event]) : existingEvents;
    await writeEvents(args.eventsPath, events);
    if (!args.quiet) {
      console.log(result.stored ? `stored snapshot ${result.snapshot.id}` : `deduped ${result.snapshot.id}`);
      if (result.event) console.log(`event ${result.event.id}: ${result.event.summary}`);
      else console.log('no new change event');
    }
    return 0;
  }

  const names = args.all ? registryProviders() : args.providers;
  if (names.length === 0) {
    console.error('select providers with --provider=Stripe,GitHub or --all-registry');
    console.error(`known: ${registryProviders().join(', ')}`);
    return 2;
  }

  const sources = registryForProviders(names);
  if (sources.length === 0) {
    console.error(`no registry sources for: ${names.join(', ')}`);
    return 2;
  }

  const results = await ingest(sources, state, httpFetcher);
  let nextState = state;
  let newEvents: NormalizedChangeEvent[] = [];
  let errors = 0;
  for (const result of results) {
    nextState = result.next;
    newEvents = newEvents.concat(result.events);
    errors += result.errors.length;
    if (!args.quiet) {
      console.log(`[${result.provider}] snapshots+${result.snapshotsStored} deduped=${result.deduped} unchanged=${result.unchanged.length} events=${result.events.length}`);
      for (const err of result.errors) console.log(`  ! ${err}`);
      for (const event of result.events) console.log(`  * ${event.summary}`);
    }
  }

  await writeFile(args.statePath, serializeIngestState(nextState), 'utf8');
  await writeEvents(args.eventsPath, mergeEvents(existingEvents, newEvents));

  if (!args.quiet) {
    console.log('');
    console.log(`${newEvents.length} new event(s), ${errors} error(s)`);
    console.log(`state: ${args.statePath}`);
    console.log(`events: ${args.eventsPath}`);
  }
  return errors > 0 && newEvents.length === 0 ? 1 : 0;
}

function parseArgs(argv: readonly string[]): Args {
  const cwd = resolve(process.cwd());
  const providers: string[] = [];
  let manualPath: string | null = null;
  for (const arg of argv) {
    if (arg.startsWith('--provider=')) providers.push(...arg.slice(11).split(',').map((s) => s.trim()).filter(Boolean));
    if (arg.startsWith('--manual=')) manualPath = resolve(arg.slice(9));
  }
  const stateIndex = argv.indexOf('--state');
  const stateValue = argv[stateIndex + 1];
  const eventsIndex = argv.indexOf('--events');
  const eventsValue = argv[eventsIndex + 1];
  return {
    cwd,
    providers,
    all: argv.includes('--all-registry'),
    statePath: stateIndex >= 0 && stateValue && !stateValue.startsWith('--') ? resolve(stateValue) : join(cwd, '.driftlock', 'observer', 'state.json'),
    eventsPath: eventsIndex >= 0 && eventsValue && !eventsValue.startsWith('--') ? resolve(eventsValue) : join(cwd, '.driftlock', 'observer', 'change-events.json'),
    manualPath,
    quiet: argv.includes('--quiet'),
  };
}

async function readIfPresent(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); } catch { return null; }
}

async function readEvents(path: string): Promise<NormalizedChangeEvent[]> {
  const text = await readIfPresent(path);
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed as NormalizedChangeEvent[];
    if (isRecord(parsed) && Array.isArray(parsed.events)) return parsed.events as NormalizedChangeEvent[];
    return [];
  } catch { return []; }
}

async function writeEvents(path: string, events: readonly NormalizedChangeEvent[]): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify({ version: 1, events }, null, 2)}\n`, 'utf8');
}

function mergeEvents(existing: readonly NormalizedChangeEvent[], incoming: readonly NormalizedChangeEvent[]): NormalizedChangeEvent[] {
  const byId = new Map(existing.map((event) => [event.id, event]));
  for (const event of incoming) byId.set(event.id, event);
  return [...byId.values()];
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}
function asKind(value: unknown): SourceKind {
  return value === 'spec' || value === 'changelog' || value === 'docs' || value === 'release' ? value : 'docs';
}
function asSignal(value: unknown): SignalKind {
  return value === 'announcement' || value === 'spec' || value === 'runtime' ? value : 'announcement';
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

process.exitCode = await main(process.argv.slice(2));
