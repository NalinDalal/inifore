import { join, resolve } from 'node:path';
import type { WatchSource } from './types.ts';
import { inferSource } from './sources.ts';

export interface ObserveArgs {
  repo: string;
  watch: WatchSource[];
  baselinePath: string;
  contractsPath: string;
  outDir: string | null;
  update: boolean;
  quiet: boolean;
  watchOnly: boolean;
}

/**
 * Shared argument parsing for the observe-family CLIs: the same sources,
 * baseline, and contracts feed observation, briefs, and proof.
 */
export function parseObserveArgs(argv: readonly string[]): ObserveArgs {
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  const repo = resolve(positional[0] ?? '.');
  const watch: WatchSource[] = [];
  for (const arg of argv) {
    if (arg.startsWith('--watch=')) watch.push(inferSource(arg.slice(8)));
  }
  const baselineIndex = argv.indexOf('--baseline');
  const baselineValue = argv[baselineIndex + 1];
  const contractsIndex = argv.indexOf('--contracts');
  const contractsValue = argv[contractsIndex + 1];
  const outIndex = argv.indexOf('--out');
  const outValue = argv[outIndex + 1];

  return {
    repo,
    watch,
    baselinePath: baselineIndex >= 0 && baselineValue && !baselineValue.startsWith('--')
      ? resolve(baselineValue)
      : join(repo, '.driftlock', 'baseline.json'),
    contractsPath: contractsIndex >= 0 && contractsValue && !contractsValue.startsWith('--')
      ? resolve(contractsValue)
      : join(repo, '.driftlock', 'contracts.json'),
    outDir: outIndex >= 0 && outValue && !outValue.startsWith('--')
      ? resolve(outValue)
      : null,
    update: argv.includes('--update'),
    quiet: argv.includes('--quiet'),
    watchOnly: argv.includes('--watch-only'),
  };
}
