#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { ingest } from './observer/ingest.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { registryForProviders, registryProviders } from './observer/registry.ts';
import { emptyIngestState, parseIngestState, serializeIngestState } from './observer/evidence.ts';
import type { InvestigationDecision, NormalizedChangeEvent, RepoMapping } from './observer/types.ts';
import { buildInvestigationPacket, makeRecord, normalizeDecision, parseDecision, renderInvestigationMarkdown, shouldRemediate } from './agent/investigate.ts';
import { buildTriagePacket, fallbackTriage, parseTriagePlan } from './agent/triage.ts';
import type { TriagePlan } from './agent/triage.ts';
import { parseObserveArgs } from './observer/args.ts';
import { runAgentCommand } from './agent/invoke.ts';
import { runFix } from './agent/fixRun.ts';

interface Args {
  eventsPath: string;
  reposPath: string;
  outDir: string;
  agent: string | null;
  provider: string[];
  allRegistry: boolean;
  statePath: string;
  remediate: boolean;
  testCommand: string | null;
  base: string;
  dryRun: boolean;
  model: string | null;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  await mkdir(args.outDir, { recursive: true });
  const started = Date.now();

  // 1) Deterministic ingestion (optional)
  let events = await readEvents(args.eventsPath);
  let ingestSummary: unknown = null;
  const providerNames = args.allRegistry ? registryProviders() : args.provider;
  if (providerNames.length > 0) {
    const state = parseIngestState(await readIfPresent(args.statePath));
    const sources = registryForProviders(providerNames);
    const results = await ingest(sources, state, httpFetcher);
    let next = state;
    const fresh: NormalizedChangeEvent[] = [];
    for (const r of results) { next = r.next; fresh.push(...r.events); }
    await mkdir(join(args.statePath, '..'), { recursive: true });
    await writeFile(args.statePath, serializeIngestState(next), 'utf8');
    events = mergeEvents(events, fresh);
    await writeEvents(args.eventsPath, events);
    ingestSummary = results.map((r) => ({ provider: r.provider, snapshotsStored: r.snapshotsStored, deduped: r.deduped, events: r.events.length, errors: r.errors }));
    console.log(`ingest: ${fresh.length} new event(s) from ${providerNames.join(',')}`);
  }

  if (events.length === 0) { console.error('no change events'); return 2; }

  // 2) Agentic triage (grounded in deterministic evidence)
  const triage = await runTriage(events, args);
  await writeFile(join(args.outDir, 'triage.json'), `${JSON.stringify(triage, null, 2)}\n`, 'utf8');
  console.log(`triage: ${triage.summary}`);

  const selected = selectEvents(events, triage);
  console.log(`selected ${selected.length}/${events.length} event(s) for investigation`);

  // 3) Agentic investigation
  const mappings = await readMappings(args.reposPath);
  if (mappings.length === 0) { console.error('no repo mappings found'); return 2; }
  const records: unknown[] = [];
  let affected = 0; let blocked = 0;

  for (const event of selected) {
    const targets = mappings.filter((repo) => matchesProvider(repo, event.provider));
    const decisions: InvestigationDecision[] = [];
    for (const repo of targets) {
      const decision = args.dryRun || !args.agent
        ? fallbackDecision(repo, event)
        : await runAgentDecision(repo, event, args.agent, args.outDir);
      const normalized = normalizeDecision(decision, repo, event);
      decisions.push(normalized);
      console.log(`${normalized.classification.toUpperCase().padEnd(20)} ${normalized.repo} <- ${event.id}`);
      console.log(`  ${normalized.summary}`);
      if (shouldRemediate(normalized)) {
        affected += 1;
        if (args.remediate) {
          if (!args.agent || !args.testCommand) { console.log('  remediation skipped: need --agent and --test'); blocked += 1; }
          else {
            const code = await runRemediation(repo, event, args, normalized);
            if (code !== 0) blocked += 1;
          }
        } else {
          console.log('  remediation: eligible (affected). re-run with --remediate --test="..." to invoke harness.');
        }
      }
    }
    const record = makeRecord(event, decisions);
    const slug = safe(event.id);
    await writeFile(join(args.outDir, `${slug}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    await writeFile(join(args.outDir, `${slug}.md`), renderInvestigationMarkdown(record), 'utf8');
    records.push({ eventId: event.id, decisions });
  }

  const manifest = {
    version: 1,
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    model: args.model,
    agent: args.agent,
    dryRun: args.dryRun,
    ingest: ingestSummary,
    triage: { summary: triage.summary, selected: selected.map((e) => e.id) },
    affected,
    blocked,
    events: events.length,
  };
  await writeFile(join(args.outDir, 'run.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log('');
  console.log(`affected=${affected} blocked=${blocked} durationMs=${manifest.durationMs}`);
  console.log(`run: ${join(args.outDir, 'run.json')}`);
  return blocked > 0 ? 1 : 0;
}

async function runTriage(events: readonly NormalizedChangeEvent[], args: Args): Promise<TriagePlan> {
  if (args.dryRun || !args.agent) return fallbackTriage(events);
  const packetPath = join(args.outDir, 'triage.packet.json');
  const outPath = join(args.outDir, 'triage.result.json');
  const packet = buildTriagePacket(events, outPath);
  await writeFile(packetPath, `${JSON.stringify(packet, null, 2)}\n`, 'utf8');
  const prompt = [
    'Read the triage packet and prioritize the change events using the cited evidence only.',
    `Packet: ${packetPath}`,
    `Write the triage JSON to: ${outPath}`,
  ].join('\n');
  const run = await runAgentCommand(args.agent, prompt, process.cwd(), join(args.outDir, 'triage.agent.log'));
  const note = run.timedOut ? `timed out after ${run.durationMs}ms` : `exit ${run.exit}`;
  if (run.exit !== 0 || run.timedOut) return { ...fallbackTriage(events), summary: `Agent triage failed (${note}); used deterministic fallback.` };
  try {
    const plan = parseTriagePlan(await readFile(outPath, 'utf8'));
    if (plan) return { ...plan, model: args.model ?? undefined };
  } catch { /* fall through */ }
  return { ...fallbackTriage(events), summary: `Agent triage output missing/invalid (${note}); used deterministic fallback.` };
}

function selectEvents(events: readonly NormalizedChangeEvent[], triage: TriagePlan): NormalizedChangeEvent[] {
  const byId = new Map(triage.items.map((item) => [item.eventId, item]));
  return events.filter((event) => {
    const item = byId.get(event.id);
    if (!item) return event.drift.some((d) => d.kind === 'breaking') || event.signal === 'spec';
    return item.action === 'investigate';
  });
}

async function runAgentDecision(repo: RepoMapping, event: NormalizedChangeEvent, agent: string, outDir: string): Promise<InvestigationDecision> {
  const decisionPath = join(outDir, `${safe(event.id)}.${safe(repo.name)}.decision.json`);
  const packetPath = join(outDir, `${safe(event.id)}.${safe(repo.name)}.packet.json`);
  const logPath = join(outDir, `${safe(event.id)}.${safe(repo.name)}.agent.log`);
  const metaPath = join(outDir, `${safe(event.id)}.${safe(repo.name)}.run.json`);
  const packet = buildInvestigationPacket(repo, event, decisionPath);
  await writeFile(packetPath, `${JSON.stringify(packet, null, 2)}\n`, 'utf8');
  const prompt = [
    'Read the investigation packet and determine whether this provider change affects the repository.',
    `Packet: ${packetPath}`,
    `Repository: ${repo.path}`,
    `Write the decision JSON to: ${decisionPath}`,
    'Only classify as affected when the cited evidence shows a real impact. Otherwise use potentially_affected or not_affected.',
  ].join('\n');
  const run = await runAgentCommand(agent, prompt, repo.path, logPath);
  let decision: InvestigationDecision | null = null;
  try { decision = parseDecision(await readFile(decisionPath, 'utf8')); } catch { /* no decision */ }
  await writeFile(metaPath, `${JSON.stringify({ agent, exit: run.exit, timedOut: run.timedOut, durationMs: run.durationMs, logPath, decisionPath, decisionFound: decision !== null }, null, 2)}\n`, 'utf8');
  if (decision) {
    if (run.exit !== 0 || run.timedOut) console.log(`  note: agent exited code=${run.exit} timedOut=${run.timedOut}; using valid decision artifact`);
    return decision;
  }
  const reason = run.timedOut ? `Investigation agent timed out after ${run.durationMs}ms; no valid decision file.` : `Investigation agent exited with code ${run.exit}; no valid decision file.`;
  return { repo: repo.name, eventId: event.id, provider: event.provider, classification: 'potentially_affected', confidence: 'low', summary: `${reason} Manual review required. (log: ${logPath})`, citations: event.citations, impactedFiles: [], nextAction: 'monitor' };
}

async function runRemediation(repo: RepoMapping, event: NormalizedChangeEvent, args: Args, decision: InvestigationDecision): Promise<number> {
  const observeArgs = parseObserveArgs([repo.path, '--baseline', join(repo.path, '.driftlock', 'baseline.json')]);
  console.log(`  -> invoking existing remediation harness for ${repo.name} (affected)`);
  const result = await runFix({ ...observeArgs, agent: args.agent, base: args.base, test: args.testCommand ?? 'npm test', maxRounds: 3, allowDirty: false, prepareOnly: false }, httpFetcher);
  const reportPath = join(args.outDir, `${safe(event.id)}.${safe(repo.name)}.remediation.json`);
  await writeFile(reportPath, `${JSON.stringify({ eventId: event.id, decision, result }, null, 2)}\n`, 'utf8');
  if (result.report?.proven) { console.log(`  REMEDIATION PROVEN (${result.report.rounds.length} round(s))`); return 0; }
  console.log(`  REMEDIATION NOT PROVEN (code=${result.code})`); return result.code === 0 ? 0 : 1;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string): string | null => {
    const prefix = `--${name}=`; const inline = argv.find((a) => a.startsWith(prefix)); if (inline) return inline.slice(prefix.length);
    const idx = argv.indexOf(`--${name}`); const v = argv[idx + 1]; return idx >= 0 && v && !v.startsWith('--') ? v : null;
  };
  const providers: string[] = [];
  for (const arg of argv) if (arg.startsWith('--provider=')) providers.push(...arg.slice(11).split(',').map((s)=>s.trim()).filter(Boolean));
  return {
    eventsPath: resolve(get('events') ?? join(process.cwd(), '.driftlock', 'observer', 'change-events.json')),
    reposPath: resolve(get('repos') ?? join(process.cwd(), '.driftlock', 'observer', 'repos.json')),
    outDir: resolve(get('out') ?? join(process.cwd(), '.driftlock', 'observer', 'runs', String(Date.now()))),
    agent: get('agent'),
    provider: providers,
    allRegistry: argv.includes('--all-registry'),
    statePath: resolve(get('state') ?? join(process.cwd(), '.driftlock', 'observer', 'state.json')),
    remediate: argv.includes('--remediate'),
    testCommand: get('test'),
    base: get('base') ?? 'HEAD',
    dryRun: argv.includes('--dry-run'),
    model: get('model'),
  };
}

async function readIfPresent(path: string): Promise<string | null> { try { return await readFile(path, 'utf8'); } catch { return null; } }
async function readEvents(path: string): Promise<NormalizedChangeEvent[]> {
  try { const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (Array.isArray(parsed)) return parsed as NormalizedChangeEvent[];
    if (isRecord(parsed) && Array.isArray(parsed.events)) return parsed.events as NormalizedChangeEvent[];
    return []; } catch { return []; }
}
async function readMappings(path: string): Promise<RepoMapping[]> {
  try { const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    const items = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.repos) ? parsed.repos : [];
    return items.flatMap((item) => { if (!isRecord(item) || typeof item.name !== 'string' || typeof item.path !== 'string') return [];
      const providers = Array.isArray(item.providers) ? item.providers.filter((p): p is string => typeof p === 'string') : undefined;
      return [{ name: item.name, path: resolve(item.path), ...(providers ? { providers } : {}) }]; });
  } catch { return []; }
}
async function writeEvents(path: string, events: readonly NormalizedChangeEvent[]): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify({ version: 1, events }, null, 2)}\n`, 'utf8');
}
function mergeEvents(existing: readonly NormalizedChangeEvent[], incoming: readonly NormalizedChangeEvent[]): NormalizedChangeEvent[] {
  const byId = new Map(existing.map((e) => [e.id, e]));
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()];
}
function matchesProvider(repo: RepoMapping, provider: string): boolean {
  if (!repo.providers || repo.providers.length === 0) return true;
  return repo.providers.some((name) => name.toLowerCase() === provider.toLowerCase());
}
function fallbackDecision(repo: RepoMapping, event: NormalizedChangeEvent): InvestigationDecision {
  return { repo: repo.name, eventId: event.id, provider: event.provider, classification: 'potentially_affected', confidence: 'low', summary: 'No investigation agent run; marked potentially_affected pending agent review (no remediation triggered).', citations: event.citations, impactedFiles: [], nextAction: 'monitor' };
}
function shellQuote(value: string): string { return "'" + value.replace(/'/g, "'\\''") + "'"; }
function runShell(command: string, prompt: string, cwd: string): Promise<number> {
  return new Promise((resolvePromise) => {
    const child = spawn(`${command} ${shellQuote(prompt)}`, { cwd, shell: true, stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
    child.on('error', () => resolvePromise(1));
    child.on('close', (code) => resolvePromise(code ?? 1));
  });
}
function safe(value: string): string { return value.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }

process.exitCode = await main(process.argv.slice(2));
