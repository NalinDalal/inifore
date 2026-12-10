#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ContractInventory } from './contract/types.ts';
import { captureContracts, providerImports } from './contract/capture.ts';
import { walk } from './walk.ts';

interface CliArgs {
  repo: string;
  outDir: string;
  quiet: boolean;
}

function parseArgs(argv: readonly string[]): CliArgs {
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const outIndex = argv.indexOf('--out');
  const outValue = argv[outIndex + 1];
  return {
    repo: resolve(positional[0] ?? '.'),
    outDir: outIndex >= 0 && outValue && !outValue.startsWith('--')
      ? resolve(outValue)
      : join(resolve(positional[0] ?? '.'), '.driftlock'),
    quiet: argv.includes('--quiet'),
  };
}

/**
 * Captures the response shape every call site expects, so a spec change
 * can be tied to the exact file and line that reads the field.
 */
async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const files = await walk(args.repo);

  const inventory: ContractInventory = {
    repo: args.repo,
    capturedAt: new Date().toISOString(),
    filesScanned: files.length,
    contracts: [],
    counts: {},
  };

  for (const file of files) {
    inventory.contracts.push(...captureContracts(file, providerImports(file)));
  }

  for (const contract of inventory.contracts) {
    inventory.counts[contract.source] = (inventory.counts[contract.source] ?? 0) + 1;
  }

  await mkdir(args.outDir, { recursive: true });
  const path = join(args.outDir, 'contracts.json');
  await writeFile(path, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');

  if (!args.quiet) {
    const fields = inventory.contracts.reduce(
      (total, contract) => total + contract.fields.length,
      0,
    );
    console.log(`${args.repo} — ${files.length} files scanned`);
    console.log(`contracts: ${inventory.contracts.length}, fields: ${fields}`);
    for (const [source, count] of Object.entries(inventory.counts).sort()) {
      console.log(`  ${source.padEnd(18)} ${count}`);
    }
    console.log(`wrote ${path}`);
  }

  return 0;
}

process.exitCode = await main(process.argv.slice(2));
