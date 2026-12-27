#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { httpFetcher } from './observer/fetchSource.ts';
import { parseObserveArgs } from './observer/args.ts';
import { gatherDrift } from './agent/gather.ts';
import { buildBrief } from './agent/brief.ts';
import type { FixBrief } from './agent/brief.ts';
import { runFix } from './agent/fixRun.ts';
import type { FixArgs } from './agent/fixRun.ts';

/**
 * Minimal agent harness: detect drift, show the brief, and (optionally) run
 * the agent + deterministic proof loop.
 *
 *   node src/run.ts <repo> --watch=<spec> --baseline <file>                  # report only
 *   node src/run.ts <repo> --watch=<spec> --baseline <file> --agent "..." --test "npm test" --base <rev>
 */
function takeFlag(argv: readonly string[], name: string): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) { value = arg.slice(name.length + 3); continue; }
    rest.push(arg);
  }
  return { value, rest };
}

function parseArgs(argv: readonly string[]): FixArgs {
  const agent = takeFlag(argv, 'agent');
  const base = takeFlag(agent.rest, 'base');
  const test = takeFlag(base.rest, 'test');
  const rounds = takeFlag(test.rest, 'max-rounds');
  const proofMode = takeFlag(rounds.rest, 'proof-mode');
  const common = parseObserveArgs(proofMode.rest);
  const maxRounds = rounds.value ? Number.parseInt(rounds.value, 10) : 3;
  const trustAgentProof = argv.includes('--trust-agent-proof') || proofMode.value === 'agent_attested_unsafe';
  return {
    ...common,
    agent: agent.value,
    base: base.value,
    test: test.value ?? 'npm test',
    maxRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? maxRounds : 3,
    allowDirty: argv.includes('--allow-dirty'),
    prepareOnly: argv.includes('--prepare'),
    trustAgentProof,
    proofMode: (proofMode.value === 'agent_driven' || proofMode.value === 'agent_attested_unsafe')
      ? proofMode.value
      : (trustAgentProof ? 'agent_attested_unsafe' : 'deterministic'),
  };
}

function formatBrief(brief: FixBrief): string {
  if (brief.tasks.length === 0) return 'no impacted reads — nothing to do';
  const lines: string[] = [`DRIFT — ${brief.tasks.length} impacted read(s)`];
  for (const task of brief.tasks) {
    const who = task.provider ? ` (${task.provider})` : '';
    lines.push(`  ${task.file}:${task.line} reads .${task.reads} [${task.confidence}]${who}`);
    lines.push(`    new type: ${task.newType ?? 'gone'}`);
    for (const change of task.changes) {
      const delta = change.before || change.after ? ` [${change.before ?? 'none'} -> ${change.after ?? 'none'}]` : '';
      lines.push(`    ${change.kind.toUpperCase()} ${change.eventPath}: ${change.detail}${delta}`);
    }
  }
  return lines.join('\n');
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const json = argv.includes('--json');

  if (!args.agent) {
    // Report-only mode: gather drift and show the brief.
    const drift = await gatherDrift(args, httpFetcher);
    if (!drift.ok) {
      console.error(drift.error);
      return drift.code;
    }
    const brief = buildBrief(drift.context.impacts, drift.context.bodies);
    if (args.outDir) {
      await mkdir(args.outDir, { recursive: true });
      await writeFile(join(args.outDir, 'brief.json'), `${JSON.stringify(brief, null, 2)}\n`, 'utf8');
    }
    if (json) console.log(JSON.stringify({ brief, events: drift.context.result.events.length, impacts: brief.tasks.length }, null, 2));
    else console.log(formatBrief(brief));
    if (brief.tasks.length > 0) {
      console.log('');
      console.log('no --agent provided (report only). Re-run with --agent "<cmd>" --test "<cmd>" --base <rev> to remediate.');
    }
    return 0;
  }

  // Agent mode: delegate to the fix harness (gather -> packet -> agent -> prove).
  console.log('inifore run: detecting drift and running remediation harness...');
  const result = await runFix(args, httpFetcher);
  return result.code;
}

process.exitCode = await main(process.argv.slice(2));
