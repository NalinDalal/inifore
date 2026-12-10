#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseObserveArgs } from './observer/args.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { gatherDrift } from './agent/gather.ts';
import { auditContracts, formatAuditReport } from './agent/audit.ts';

/**
 * Bootstrap/stale-code audit: compare existing contract reads against current specs.
 * Does not rely on baseline drift. Exits 1 when likely incompatibilities are found.
 */
async function main(argv: readonly string[]): Promise<number> {
  const args = parseObserveArgs(argv);
  const json = argv.includes('--json');

  const drift = await gatherDrift(args, httpFetcher);
  if (!drift.ok) {
    console.error(drift.error);
    return drift.code;
  }

  const report = auditContracts(drift.context.contracts, drift.context.bodies);

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const path = join(args.outDir, 'audit.json');
    await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    if (!args.quiet && !json) console.log(`wrote ${path}`);
  }

  if (json) console.log(JSON.stringify(report, null, 2));
  else if (!args.quiet) console.log(formatAuditReport(report));

  return report.findings.some((f) => f.confidence === 'likely') ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
