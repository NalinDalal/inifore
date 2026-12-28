import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ContractInventory } from './contract/types.ts';
import type { Fetcher, WatchSource } from './observer/types.ts';
import type { Inventory } from './types.ts';
import { captureContracts, providerImports } from './contract/capture.ts';
import { emptyBaseline, serializeBaseline } from './observer/baseline.ts';
import { httpFetcher } from './observer/fetchSource.ts';
import { observe } from './observer/observe.ts';
import { toMarkdown } from './report.ts';
import { scan } from './scan.ts';
import { walk } from './walk.ts';
import { discoverRepository, discoverySummary } from './backend/discovery.ts';
import type { DiscoveryResult } from './backend/discovery.ts';
import { readRepoConfig } from './backend/repoSources.ts';

export interface InitOptions {
  repo: string;
  /** Defaults to `<repo>/.driftlock`. */
  outDir?: string;
  skip?: readonly string[];
  /** Also fetch every discovered source once and write baseline.json. */
  baseline?: boolean;
  /** Extra explicit sources appended to the discovered watch list. */
  watch?: readonly WatchSource[];
  /** Injectable for tests; defaults to the real conditional HTTP fetcher. */
  fetcher?: Fetcher;
}

export interface InitResult {
  repo: string;
  outDir: string;
  inventory: Inventory;
  discovery: DiscoveryResult;
  contracts: ContractInventory;
  sources: WatchSource[];
  baselinePath: string | null;
  baselineEstablished: number;
  baselineFailed: string[];
  files: string[];
}

/**
 * One-command install for a repository: scan every third-party API surface,
 * capture call-site contracts, discover provider contract sources, and write
 * everything the observe/brief/fix/pr CLIs need into `.driftlock/`.
 */
export async function initRepo(options: InitOptions): Promise<InitResult> {
  const repo = resolve(options.repo);
  const outDir = resolve(options.outDir ?? join(repo, '.driftlock'));

  const inventory = await scan(repo, { skip: options.skip });
  const files = await walk(repo, { skip: options.skip });

  const contracts: ContractInventory = {
    repo,
    capturedAt: new Date().toISOString(),
    filesScanned: files.length,
    contracts: [],
    counts: {},
  };
  for (const file of files) {
    contracts.contracts.push(...captureContracts(file, providerImports(file)));
  }
  for (const contract of contracts.contracts) {
    contracts.counts[contract.source] = (contracts.counts[contract.source] ?? 0) + 1;
  }

  const declared = await readRepoConfig(repo);
  const detectedProviderNames = inventory.providers.map((provider) => provider.name);
  const discovery = await discoverRepository({
    workspace: repo,
    files,
    detectedProviderNames,
    declaredSources: declared,
  });

  const sources = buildWatchSources(discovery, options.watch ?? []);

  await mkdir(outDir, { recursive: true });
  const inventoryPath = join(outDir, 'inventory.json');
  const markdownPath = join(outDir, 'inventory.md');
  const contractsPath = join(outDir, 'contracts.json');
  const discoveryPath = join(outDir, 'discovery.json');
  const watchPath = join(outDir, 'watch.json');

  await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');
  await writeFile(markdownPath, toMarkdown(inventory), 'utf8');
  await writeFile(contractsPath, `${JSON.stringify(contracts, null, 2)}\n`, 'utf8');
  await writeFile(discoveryPath, `${JSON.stringify({
    repo,
    generatedAt: new Date().toISOString(),
    ...discoverySummary(discovery),
  }, null, 2)}\n`, 'utf8');
  await writeFile(watchPath, `${JSON.stringify(sources, null, 2)}\n`, 'utf8');

  const written = [inventoryPath, markdownPath, contractsPath, discoveryPath, watchPath];
  let baselinePath: string | null = null;
  let baselineEstablished = 0;
  let baselineFailed: string[] = [];

  if (options.baseline === true) {
    const observed = await observe(sources, emptyBaseline(), options.fetcher ?? httpFetcher);
    baselinePath = join(outDir, 'baseline.json');
    await writeFile(baselinePath, serializeBaseline(observed.next), 'utf8');
    written.push(baselinePath);
    baselineEstablished = observed.established.length + observed.unchanged.length;
    baselineFailed = observed.events
      .filter((event) => event.kind === 'warning')
      .map((event) => `${event.source}: ${event.detail}`);
  }

  return {
    repo,
    outDir,
    inventory,
    discovery,
    contracts,
    sources,
    baselinePath,
    baselineEstablished,
    baselineFailed,
    files: written,
  };
}

/**
 * Converts selected discovery contracts into watch entries. IDs match
 * `sourcesFromProviders` (`Provider:kind`) so later observe runs dedupe
 * against the provider rollup instead of polling the same URL twice.
 */
export function buildWatchSources(
  discovery: DiscoveryResult,
  extra: readonly WatchSource[] = [],
): WatchSource[] {
  const out: WatchSource[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();

  const add = (source: WatchSource): void => {
    if (seenIds.has(source.id) || seenUrls.has(source.url)) return;
    seenIds.add(source.id);
    seenUrls.add(source.url);
    out.push({ id: source.id, url: source.url, kind: source.kind });
  };

  for (const source of extra) add(source);
  for (const candidate of discovery.selected) {
    const base = `${candidate.provider}:${candidate.kind}`;
    const id = seenIds.has(base) ? `${base}:${candidate.label}` : base;
    add({ id, url: candidate.url, kind: candidate.kind });
  }
  return out;
}
