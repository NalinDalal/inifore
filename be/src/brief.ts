#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseObserveArgs } from './observer/args.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { gatherDrift } from './agent/gather.ts';
import { buildBrief } from './agent/brief.ts';
import type { FixBrief } from './agent/brief.ts';

/**
 * Emits the deterministic half of a fix: which read sites drifted, what
 * the field looks like in the new spec, and the exact events behind it.
 * An LLM agent turns this brief into a patch; nothing here guesses at
 * the patch itself. Exits 0 whenever the brief was produced.
 */
async function main(argv: readonly string[]): Promise<number> {
  const args = parseObserveArgs(argv);
  const json = argv.includes('--json');

  const drift = await gatherDrift(args, httpFetcher);
  if (!drift.ok) {
    console.error(drift.error);
    return drift.code;
  }
  const brief = buildBrief(drift.context.impacts, drift.context.bodies);

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'brief.json');
    await writeFile(path, `${JSON.stringify(brief, null, 2)}\n`, 'utf8');
    if (!args.quiet && !json) console.log(`wrote ${path}`);
  }

  if (json) console.log(JSON.stringify(brief, null, 2));
  else if (!args.quiet) console.log(formatBrief(brief));
  return 0;
}

function formatBrief(brief: FixBrief): string {
  if (brief.tasks.length === 0) return 'no impacted reads — nothing to brief';
  const lines: string[] = [`FIX BRIEF — ${brief.tasks.length} task(s)`];
  for (const task of brief.tasks) {
    lines.push('');
    const who = task.provider ? ` (${task.provider})` : '';
    lines.push(`${task.file}:${task.line} reads .${task.reads} [${task.confidence}]${who}`);
    lines.push(`  new type: ${task.newType ?? 'gone'}`);
    for (const prop of task.newProperties) lines.push(`    .${prop.name}: ${prop.type}`);
    for (const change of task.changes) {
      const delta = change.before || change.after
        ? ` [${change.before ?? 'none'} -> ${change.after ?? 'none'}]`
        : '';
      lines.push(`  ${change.kind.toUpperCase()} ${change.eventPath}: ${change.detail}${delta}`);
    }
  }
  return lines.join('\n');
}

process.exitCode = await main(process.argv.slice(2));
