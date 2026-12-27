#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { initRepo } from './init.ts';
import type { InitResult } from './init.ts';
import { inferSource } from './observer/sources.ts';
import { scan } from './scan.ts';
import { toConsole, toMarkdown } from './report.ts';

interface ScanArgs {
  root: string;
  outDir: string | null;
  quiet: boolean;
  skip: string[];
  baseline: boolean;
  watchUrls: string[];
}

const USAGE = `inifore - drift-aware API change harness

Usage:
  inifore [scan] <repo> [--out .driftlock] [--skip a,b] [--quiet]
  inifore endpoints <repo> [--query <text>] [--json] [--out .driftlock] [--inventory]
  inifore init <repo> [--out .driftlock] [--baseline] [--watch <url>]
  inifore observe <repo> --watch=<spec> --baseline <file> [--out .driftlock]
  inifore contract <repo> [--out .driftlock]
  inifore brief <repo> --watch=<spec> --baseline <file> [--out .driftlock]
  inifore prove <repo> --watch=<spec> --baseline <file> --base <rev> --test "npm test"
  inifore fix <repo> --watch=<spec> --baseline <file> --agent "<cmd>" --test "npm test" --base <rev>
  inifore run <repo> --watch=<spec> --baseline <file> [--agent "<cmd>" --test "npm test" --base <rev>]
  inifore pr <repo> --base <rev> [--create]
  inifore audit <repo>
  inifore agentic --events <file> --repos <file> [--agent "<cmd>" --remediate --test "npm test"]
  inifore runner run-job --job <file|-> [--workdir <dir>]
  inifore demo [--scenario success|failure] [--out artifacts/demo]
  inifore web

MVP loop: init/scan -> observe drift -> brief -> fix (agent + proof) -> pr.`;

const SCRIPT_COMMANDS: Record<string, string> = {
  observe: './observe.ts',
  contract: './contract.ts',
  audit: './audit.ts',
  brief: './brief.ts',
  prove: './prove.ts',
  fix: './fix.ts',
  pr: './pr.ts',
  runner: './runner.ts',
  agentic: './agentic.ts',
  ingest: './ingest.ts',
  investigate: './investigate.ts',
  endpoints: './endpoints.ts',
  web: './web/server.ts',
  run: './run.ts',
  demo: './demo.ts',
};

function parseFlags(argv: readonly string[]): ScanArgs {
  let repoArg: string | null = null;
  let outArg: string | null = null;
  const skip: string[] = [];
  const watchUrls: string[] = [];
  let quiet = false;
  let baseline = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--quiet') { quiet = true; continue; }
    if (arg === '--baseline') { baseline = true; continue; }
    if (arg === '--out' || arg.startsWith('--out=')) {
      const next = arg === '--out' ? argv[i + 1] : arg.slice('--out='.length);
      if (arg === '--out' && next !== undefined && !next.startsWith('--')) i += 1;
      if (next !== undefined && !next.startsWith('--') && next.length > 0) outArg = next;
      continue;
    }
    if (arg === '--skip' || arg.startsWith('--skip=')) {
      const next = arg === '--skip' ? argv[i + 1] : arg.slice('--skip='.length);
      if (arg === '--skip' && next !== undefined && !next.startsWith('--')) i += 1;
      if (next !== undefined) skip.push(...next.split(',').map((name) => name.trim()).filter(Boolean));
      continue;
    }
    if (arg === '--watch' || arg.startsWith('--watch=')) {
      const next = arg === '--watch' ? argv[i + 1] : arg.slice('--watch='.length);
      if (arg === '--watch' && next !== undefined && !next.startsWith('--')) i += 1;
      if (next !== undefined && next.length > 0) watchUrls.push(next);
      continue;
    }
    if (arg.startsWith('--')) continue;
    if (repoArg === null) repoArg = arg;
  }

  const root = resolve(repoArg ?? '.');
  return {
    root,
    outDir: outArg === null ? null : resolve(outArg),
    quiet,
    skip,
    baseline,
    watchUrls,
  };
}

async function runScan(args: ScanArgs): Promise<number> {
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

async function runInit(args: ScanArgs): Promise<number> {
  const outDir = args.outDir ?? join(args.root, '.driftlock');
  const result = await initRepo({
    repo: args.root,
    outDir,
    skip: args.skip,
    baseline: args.baseline,
    watch: args.watchUrls.map(inferSource),
  });
  printInit(result, args.quiet);
  return args.baseline && result.baselineFailed.length > 0 ? 1 : 0;
}

function printInit(result: InitResult, quiet: boolean): void {
  if (quiet) return;
  console.log(toConsole(result.inventory));
  console.log('');
  console.log(`contracts: ${result.contracts.contracts.length} across ${result.contracts.filesScanned} files`);

  console.log(`watch sources: ${result.sources.length}`);
  for (const source of result.sources) {
    console.log(`  ${source.id.padEnd(24)} ${source.kind.padEnd(9)} ${source.url}`);
  }

  const selected = result.discovery.selected;
  if (selected.length > 0) {
    console.log('selected contracts:');
    for (const candidate of selected) {
      const version = candidate.version ? ` v${candidate.version}` : '';
      console.log(`  ${candidate.provider} ${candidate.kind}${version} [${candidate.resolution}, ${candidate.confidence}, ${candidate.origin}]`);
    }
  }
  if (result.discovery.unresolved.length > 0) {
    console.log('unresolved providers:');
    for (const item of result.discovery.unresolved) {
      console.log(`  ${item.provider}: ${item.reason}`);
    }
  }
  if (result.discovery.warnings.length > 0) {
    console.log('warnings:');
    for (const warning of result.discovery.warnings) console.log(`  ${warning}`);
  }

  console.log('');
  for (const file of result.files) console.log(`wrote ${file}`);
  if (result.baselinePath) {
    console.log(`baseline: ${result.baselineEstablished} source(s) established`);
    for (const failure of result.baselineFailed) console.log(`  failed ${failure}`);
  }
}

function runScript(scriptRel: string, argv: readonly string[]): Promise<number> {
  const script = resolve(import.meta.dirname, scriptRel);
  return new Promise((resolveCode) => {
    const child = spawn(process.execPath, [script, ...argv], { stdio: 'inherit' });
    child.on('error', (error) => {
      console.error(error.message);
      resolveCode(1);
    });
    child.on('close', (code) => resolveCode(code ?? 1));
  });
}

async function main(argv: readonly string[]): Promise<number> {
  const first = argv[0];
  if (first === '--help' || first === '-h' || first === 'help') {
    console.log(USAGE);
    return 0;
  }
  if (first === 'init' || first === 'install') {
    try {
      return await runInit(parseFlags(argv.slice(1)));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
  }
  if (first === 'scan') return runScan(parseFlags(argv.slice(1)));

  const script = first ? SCRIPT_COMMANDS[first] : undefined;
  if (script) return runScript(script, argv.slice(1));

  // default: scan (backward compat)
  return runScan(parseFlags(argv));
}

process.exitCode = await main(process.argv.slice(2));
