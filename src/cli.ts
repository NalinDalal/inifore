#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { scan } from './scan.ts';
import { toConsole, toMarkdown } from './report.ts';

interface CliArgs {
  root: string;
  outDir: string | null;
  quiet: boolean;
  skip: string[];
}

function parseArgs(argv: readonly string[]): CliArgs {
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const root = resolve(positional[0] ?? '.');
  const outIndex = argv.indexOf('--out');
  const outValue = argv[outIndex + 1];
  const outArg = outValue && !outValue.startsWith('--') ? outValue : undefined;
  const skipIndex = argv.indexOf('--skip');
  const skipValue = skipIndex >= 0 ? argv[skipIndex + 1] : undefined;

  return {
    root,
    outDir: outIndex < 0 ? null : resolve(outArg ?? '.driftlock'),
    quiet: argv.includes('--quiet'),
    skip: skipValue && !skipValue.startsWith('--')
      ? skipValue.split(',').map((name) => name.trim()).filter(Boolean)
      : [],
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const inventory = await scan(args.root, { skip: args.skip });

  if (args.outDir) {
    await mkdir(args.outDir, { recursive: true });
    const jsonPath = join(args.outDir, 'inventory.json');
    await writeFile(jsonPath, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');
    const mdPath = join(args.outDir, 'inventory.md');
    await writeFile(mdPath, toMarkdown(inventory), 'utf8');
    if (!args.quiet) console.log(`wrote ${jsonPath}`);
    if (!args.quiet) console.log(`wrote ${mdPath}`);
  }

  if (!args.quiet) console.log(toConsole(inventory));
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
