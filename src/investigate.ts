#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { buildInvestigationPacket, makeRecord, normalizeDecision, parseDecision, renderInvestigationMarkdown, shouldRemediate } from './agent/investigate.ts';
import { runAgentCommand } from './agent/invoke.ts';
import type { InvestigationDecision, NormalizedChangeEvent, RepoMapping } from './observer/types.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { parseObserveArgs } from './observer/args.ts';
import { runFix } from './agent/fixRun.ts';

interface Args {
  eventsPath: string;
  mappingsPath: string;
  outDir: string;
  agent: string | null;
  eventId: string | null;
  provider: string | null;
  remediate: boolean;
  testCommand: string | null;
  base: string;
  dryRun: boolean;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const events = (await readEvents(args.eventsPath)).filter((event) => {
    if (args.eventId && event.id !== args.eventId) return false;
    if (args.provider && event.provider.toLowerCase() !== args.provider.toLowerCase()) return false;
    return true;
  });
  if (events.length === 0) {
    console.error('no matching change events');
    return 2;
  }
  const mappings = await readMappings(args.mappingsPath);
  if (mappings.length === 0) {
    console.error('no repo mappings found');
    return 2;
  }

  await mkdir(args.outDir, { recursive: true });
  let affected = 0;
  let blocked = 0;

  for (const event of events) {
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
          if (!args.agent || !args.testCommand) {
            console.log('  remediation skipped: --remediate requires --agent and --test');
            blocked += 1;
          } else {
            const code = await runRemediation(repo, event, args, normalized);
            if (code !== 0) blocked += 1;
          }
        } else {
          console.log('  remediation: eligible (affected). Re-run with --remediate --agent="..." --test="..." to invoke harness.');
        }
      }
    }

    const record = makeRecord(event, decisions);
    const slug = safe(event.id);
    await writeFile(join(args.outDir, `${slug}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    await writeFile(join(args.outDir, `${slug}.md`), renderInvestigationMarkdown(record), 'utf8');
  }

  console.log('');
  console.log(`affected=${affected} blocked=${blocked}`);
  console.log(`reports: ${args.outDir}`);
  return blocked > 0 ? 1 : 0;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string): string | null => {
    const prefix = `--${name}=`;
    const inline = argv.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const idx = argv.indexOf(`--${name}`);
    const value = argv[idx + 1];
    return idx >= 0 && value && !value.startsWith('--') ? value : null;
  };
  return {
    eventsPath: resolve(get('events') ?? join(process.cwd(), '.driftlock', 'observer', 'change-events.json')),
    mappingsPath: resolve(get('repos') ?? join(process.cwd(), '.driftlock', 'observer', 'repos.json')),
    outDir: resolve(get('out') ?? join(process.cwd(), '.driftlock', 'observer', 'investigations')),
    agent: get('agent'),
    eventId: get('event'),
    provider: get('provider'),
    remediate: argv.includes('--remediate'),
    testCommand: get('test'),
    base: get('base') ?? 'HEAD',
    dryRun: argv.includes('--dry-run'),
  };
}

async function readEvents(path: string): Promise<NormalizedChangeEvent[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (Array.isArray(parsed)) return parsed as NormalizedChangeEvent[];
    if (isRecord(parsed) && Array.isArray(parsed.events)) return parsed.events as NormalizedChangeEvent[];
    return [];
  } catch { return []; }
}

async function readMappings(path: string): Promise<RepoMapping[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    const items = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.repos) ? parsed.repos : [];
    return items.flatMap((item) => {
      if (!isRecord(item) || typeof item.name !== 'string' || typeof item.path !== 'string') return [];
      const providers = Array.isArray(item.providers) ? item.providers.filter((p): p is string => typeof p === 'string') : undefined;
      return [{ name: item.name, path: resolve(item.path), ...(providers ? { providers } : {}) }];
    });
  } catch { return []; }
}

function matchesProvider(repo: RepoMapping, provider: string): boolean {
  if (!repo.providers || repo.providers.length === 0) return true;
  return repo.providers.some((name) => name.toLowerCase() === provider.toLowerCase());
}

function fallbackDecision(repo: RepoMapping, event: NormalizedChangeEvent): InvestigationDecision {
  return {
    repo: repo.name,
    eventId: event.id,
    provider: event.provider,
    classification: 'potentially_affected',
    confidence: 'low',
    summary: 'No investigation agent run; marked potentially_affected pending agent review (no remediation triggered).',
    citations: event.citations,
    impactedFiles: [],
    nextAction: 'monitor',
  };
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
  const meta = { agent, exit: run.exit, timedOut: run.timedOut, durationMs: run.durationMs, logPath, decisionPath, decisionFound: decision !== null };
  await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  if (decision) {
    if (run.exit !== 0 || run.timedOut) {
      console.log(`  note: agent exited code=${run.exit} timedOut=${run.timedOut}; using valid decision artifact`);
    }
    return decision;
  }
  const reason = run.timedOut
    ? `Investigation agent timed out after ${run.durationMs}ms; no valid decision file.`
    : `Investigation agent exited with code ${run.exit}; no valid decision file.`;
  return {
    repo: repo.name, eventId: event.id, provider: event.provider,
    classification: 'potentially_affected', confidence: 'low',
    summary: `${reason} Manual review required. (log: ${logPath})`,
    citations: event.citations, impactedFiles: [], nextAction: 'monitor',
  };
}

async function runRemediation(repo: RepoMapping, event: NormalizedChangeEvent, args: Args, decision: InvestigationDecision): Promise<number> {
  // Existing harness is invoked only for affected decisions.
  // It uses the target repo's own watch/baseline/contracts configuration.
  const observeArgs = parseObserveArgs([repo.path, '--baseline', join(repo.path, '.driftlock', 'baseline.json')]);
  console.log(`  -> invoking existing remediation harness for ${repo.name} (affected)`);
  const result = await runFix({
    ...observeArgs,
    agent: args.agent,
    base: args.base,
    test: args.testCommand ?? 'npm test',
    maxRounds: 3,
    allowDirty: false,
    prepareOnly: false,
  }, httpFetcher);
  const reportPath = join(args.outDir, `${safe(event.id)}.${safe(repo.name)}.remediation.json`);
  await writeFile(reportPath, `${JSON.stringify({ eventId: event.id, decision, result }, null, 2)}\n`, 'utf8');
  if (result.report?.proven) {
    console.log(`  REMEDIATION PROVEN (${result.report.rounds.length} round(s))`);
    return 0;
  }
  console.log(`  REMEDIATION NOT PROVEN (code=${result.code})`);
  return result.code === 0 ? 0 : 1;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\''`)}'`;
}

function runShell(command: string, prompt: string, cwd: string): Promise<number> {
  return new Promise((resolvePromise) => {
    const child = spawn(`${command} ${shellQuote(prompt)}`, {
      cwd,
      shell: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: process.env,
    });
    child.on('error', () => resolvePromise(1));
    child.on('close', (code) => resolvePromise(code ?? 1));
  });
}

function safe(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

process.exitCode = await main(process.argv.slice(2));
