import type { ObserveArgs } from '../observer/args.ts';
import { bodiesOf, parseBaseline } from '../observer/baseline.ts';
import { observe } from '../observer/observe.ts';
import { matchImpacts } from '../contract/match.ts';
import { collectSources, loadContracts, readIfPresent } from '../store.ts';
import type { DriftEvent, Fetcher, ObserveResult, WatchSource } from '../observer/types.ts';
import type { Contract, Impact } from '../contract/types.ts';

export interface DriftContext {
  sources: WatchSource[];
  result: ObserveResult;
  impacts: Impact[];
  contracts: Contract[];
  bodies: Record<string, string>;
  unreachable: string[];
}

export type DriftStatus =
  | { ok: true; context: DriftContext }
  | { ok: false; code: 2; error: string };

/**
 * Shared prelude for observe-family CLIs: load sources/contracts, observe,
 * match impacts. Keeps brief/prove/fix behavior aligned.
 */
export async function gatherDrift(
  args: ObserveArgs,
  fetcher: Fetcher,
): Promise<DriftStatus> {
  const sources = await collectSources(args.repo, args.watch, { watchOnly: args.watchOnly });
  if (sources.length === 0) {
    return {
      ok: false,
      code: 2,
      error: 'no sources to watch: run `node src/cli.ts <repo> --out .driftlock` first,\nor add .driftlock/watch.json, or pass --watch=<url>',
    };
  }

  const baseline = parseBaseline(await readIfPresent(args.baselinePath));
  const result = await observe(sources, baseline, fetcher);
  const contracts = await loadContracts(args.contractsPath);
  const impacts = matchImpacts(contracts, result.events);
  const unreachable = result.events
    .filter((event) => event.detail === 'fetch failed, source not checked')
    .map((event) => event.source);

  return {
    ok: true,
    context: {
      sources,
      result,
      impacts,
      contracts,
      bodies: bodiesOf(result.next),
      unreachable,
    },
  };
}

export function noImpactsError(context: DriftContext): string {
  if (context.unreachable.length > 0) {
    return `cannot proceed, source(s) unreachable: ${context.unreachable.join(', ')}`;
  }
  return 'no impacts found: the baseline may already include the new spec,\nor contracts are missing — observe against the pre-change baseline first';
}
