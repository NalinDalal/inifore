import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Contract } from './contract/types.ts';
import type { Database } from '../db.ts';
import type { WatchSource } from './observer/types.ts';
import { dedupeSources, parseWatchFile } from './observer/sources.ts';
import { sourcesFromProviders } from './observer/sources.ts';
export { openDatabase } from './backend/db.ts';
import type { Inventory, ProviderUsage } from './types.ts';

/** Reads a file, null when absent or unreadable. */
export async function readIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** Loads `.driftlock/contracts.json`, empty on any malformation. */
export async function loadContracts(path: string): Promise<Contract[]> {
  const text = await readIfPresent(path);
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || !('contracts' in parsed)) {
      return [];
    }
    const contracts = parsed.contracts;
    if (!Array.isArray(contracts)) return [];
    return contracts.filter(isContract);
  } catch {
    return [];
  }
}

function isContract(value: unknown): value is Contract {
  if (typeof value !== 'object' || value === null) return false;
  if (!('file' in value) || typeof value.file !== 'string') return false;
  if (!('line' in value) || typeof value.line !== 'number') return false;
  if (!('fields' in value) || !Array.isArray(value.fields)) return false;
  return true;
}

/** Loads the provider rollup from a repo's inventory, empty when absent. */
export async function loadProviders(repo: string): Promise<ProviderUsage[]> {
  const text = await readIfPresent(join(repo, '.driftlock', 'inventory.json'));
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || !('providers' in parsed)) {
      return [];
    }
    const providers = parsed.providers;
    if (!Array.isArray(providers)) return [];
    return providers.filter(isProviderUsage);
  } catch {
    return [];
  }
}

/**
 * The watch list for a repo: explicit CLI sources, then `.driftlock/watch.json`,
 * then one source per provider the scan attributed. Deduplicated by id.
 */
export async function collectSources(
  repo: string,
  watch: readonly WatchSource[] = [],
  options: { watchOnly?: boolean } = {},
  db: Database | null = null,
): Promise<WatchSource[]> {
  if (options.watchOnly) return dedupeSources([...watch]);

  // If a database is available, check repo_sources for persisted local specs first.
  // These are the discovery results from the sync pipeline and must take precedence
  // over remote registry/changelog sources to prevent silent source replacement.
  // If the table doesn't exist or queries fail, fall through to default behavior.
  let dbSources: WatchSource[] = [];
  if (db) {
    try {
      const rows = db.prepare('SELECT * FROM repo_sources WHERE repo_id = ? ORDER BY provider, kind').all(repo);
      for (const row of rows) {
        if (row.kind !== 'spec') continue;
        const origin = row.origin === 'registry' ? 'registry' : 'custom';
        dbSources.push({
          id: String(row.id),
          url: String(row.url),
          kind: row.kind,
          provider: String(row.provider),
          label: String(row.label),
          origin,
        });
      }
    } catch {
      // repo_sources table doesn't exist or is inaccessible; use default behavior
    }
  }

  const providers = await loadProviders(repo);
  const fromFile = parseWatchFile(await readIfPresent(join(repo, '.driftlock', 'watch.json')));

  // Persisted local specs (from db) take priority, then explicit/watch sources,
  // then file watch sources, then provider-derived sources (registry/changelog last).
  return dedupeSources([...watch, ...fromFile, ...dbSources, ...sourcesFromProviders(providers)]);
}

function isProviderUsage(value: unknown): value is ProviderUsage {
  if (typeof value !== 'object' || value === null) return false;
  if (!('name' in value) || typeof value.name !== 'string') return false;
  if (!('findings' in value) || !Array.isArray(value.findings)) return false;
  return true;
}

/** Loads `.driftlock/inventory.json`, null when absent or malformed. */
export async function loadInventory(repo: string): Promise<Inventory | null> {
  const text = await readIfPresent(join(repo, '.driftlock', 'inventory.json'));
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isInventory(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isInventory(value: unknown): value is Inventory {
  if (typeof value !== 'object' || value === null) return false;
  if (!('findings' in value) || !Array.isArray(value.findings)) return false;
  if (!('providers' in value) || !Array.isArray(value.providers)) return false;
  if (!('repo' in value) || typeof value.repo !== 'string') return false;
  return true;
}
