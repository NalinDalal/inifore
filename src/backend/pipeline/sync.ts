import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database, RepoRow, RepoSourceRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { newId, nowIso } from '../db.ts';
import { walk } from '../../walk.ts';
import { scan } from '../../scan.ts';
import { captureContracts, providerImports } from '../../contract/capture.ts';
import { matchImpacts } from '../../contract/match.ts';
import { ingest } from '../../observer/ingest.ts';
import type { RegistryLikeSource } from '../../observer/ingest.ts';
import { parseIngestState, serializeIngestState } from '../../observer/evidence.ts';
import { httpFetcher } from '../../observer/fetchSource.ts';
import type { IngestState, NormalizedChangeEvent } from '../../observer/types.ts';
import type { ContractInventory } from '../../contract/types.ts';
import { ensureWorkspace } from '../workspaces.ts';
import { readRepoConfig } from '../repoSources.ts';
import { discoverRepository, discoverySummary } from '../discovery.ts';
import { kvGet, kvSet, severityOf, sourceRowId, storeEvidence } from './shared.ts';

export interface SyncDeps {
  db: Database;
  config: WebConfig;
}

export interface SyncResult {
  repoId: string;
  filesScanned: number;
  contracts: number;
  events: number;
  breaking: number;
  impacts: number;
  sources: number;
}

function artifactsDir(config: WebConfig, repoId: string): string {
  return join(config.dataDir, 'runs', repoId);
}

function toRegistrySource(row: RepoSourceRow): RegistryLikeSource {
  return { id: row.id, url: row.url, kind: row.kind, provider: row.provider };
}

/**
 * Auto-monitor only machine-readable specs by default, so the feed stays signal.
 *
 * Preference: declared config > local discovered specs > inferred registry
 * (with explicit version/provenance). Manual UI sources are an override and
 * are never overwritten. Discovery evidence is always persisted.
 */
async function ensureSources(
  db: Database,
  repo: RepoRow,
  providerNames: readonly string[],
  workspace: string,
  files: readonly import('../../types.ts').SourceFile[],
): Promise<{ count: number; warnings: string[] }> {
  const declared = await readRepoConfig(workspace);
  const override = (repo.provider_override ?? '').trim();
  const declaredWithOverride = override
    ? [{ provider: 'override', kind: 'spec' as const, label: 'provider override', url: override }, ...declared]
    : declared;
  const discovery = await discoverRepository({
    workspace,
    files,
    detectedProviderNames: providerNames,
    declaredSources: declaredWithOverride,
  });
  kvSet(db, repo.id, 'discovery-result', JSON.stringify(discoverySummary(discovery)));
  // also persist a compact status
  kvSet(db, repo.id, 'discovery-status', JSON.stringify({
    at: nowIso(),
    providers: discovery.providers.map((p) => p.name),
    selected: discovery.selected.map((s) => ({ provider: s.provider, label: s.label, resolution: s.resolution, origin: s.origin, url: s.url, version: s.version })),
    unresolved: discovery.unresolved.map((u) => ({ provider: u.provider, reason: u.reason })),
    warnings: discovery.warnings,
  }));

  const existing = db.prepare('SELECT * FROM repo_sources WHERE repo_id = ?').all(repo.id);
  const existingProviders = new Set(existing.map((row) => String(row.provider).toLowerCase()));
  const existingUrls = new Set(existing.map((row) => String(row.url)));
  // A provider that already has a source row (manual, declared, or from an
  // earlier sync) owns its feed; discovery only fills providers that have none.
  const insert = db.prepare(`
    INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const now = nowIso();
  let inserted = 0;
  for (const source of discovery.selected) {
    const providerKey = source.provider.toLowerCase();
    if (existingProviders.has(providerKey)) continue;
    if (existingUrls.has(source.url)) continue;
    const origin = source.origin === 'declared' || source.origin === 'local' ? 'custom' : 'registry';
    insert.run(sourceRowId(source.provider, source.kind, source.label, repo.id, source.url), repo.id, source.provider, source.kind, source.label, source.url, origin, now);
    existingUrls.add(source.url);
    inserted += 1;
  }
  return { count: existing.length + inserted, warnings: discovery.warnings };
}

function insertEvent(
  db: Database,
  repo: RepoRow,
  event: NormalizedChangeEvent,
  impacts: ReturnType<typeof matchImpacts>,
): boolean {
  const id = newId('drift');
  const result = db.prepare(`
    INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(repo_id, event_key) DO NOTHING
  `).run(
    id,
    repo.id,
    repo.user_id,
    event.provider,
    event.id,
    event.sourceId,
    event.sourceKind,
    event.summary,
    severityOf(event),
    event.detectedAt,
    JSON.stringify(event),
    JSON.stringify(impacts),
    nowIso(),
  );
  return result.changes > 0;
}

export async function syncRepository(
  deps: SyncDeps,
  repo: RepoRow,
  report: (progress: number, message: string) => void,
): Promise<SyncResult> {
  const { db, config } = deps;
  report(5, 'preparing workspace');
  const workspace = await ensureWorkspace(db, config, repo);

  report(20, 'scanning repository for API usage');
  const inventory = await scan(workspace);

  report(35, 'capturing call-site contracts');
  const files = await walk(workspace);
  const inventoryContracts: ContractInventory = {
    repo: workspace,
    capturedAt: nowIso(),
    filesScanned: files.length,
    contracts: [],
    counts: {},
  };
  for (const file of files) {
    inventoryContracts.contracts.push(...captureContracts(file, providerImports(file)));
  }
  for (const contract of inventoryContracts.contracts) {
    inventoryContracts.counts[contract.source] = (inventoryContracts.counts[contract.source] ?? 0) + 1;
  }

  const dir = artifactsDir(config, repo.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'contracts.json'), `${JSON.stringify(inventoryContracts, null, 2)}\n`, 'utf8');
  await writeFile(join(dir, 'inventory.json'), `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');

  const detectedProviders = inventory.providers.map((provider) => provider.name);
  const ensured = await ensureSources(db, repo, detectedProviders, workspace, files);
  const discoveryWarnings = ensured.warnings;
  const sourceRows = db.prepare('SELECT * FROM repo_sources WHERE repo_id = ? ORDER BY provider, kind').all(repo.id);
  const sources: RegistryLikeSource[] = [];
  for (const row of sourceRows) {
    sources.push(toRegistrySource({
      id: String(row.id),
      repo_id: String(row.repo_id),
      provider: String(row.provider),
      kind: row.kind === 'spec' || row.kind === 'changelog' || row.kind === 'docs' || row.kind === 'release' ? row.kind : 'spec',
      label: String(row.label),
      url: String(row.url),
      origin: row.origin === 'registry' ? 'registry' : 'custom',
      created_at: String(row.created_at),
    }));
  }

  report(50, `checking ${sources.length} provider source(s)`);
  const previousState: IngestState = parseIngestState(kvGet(db, repo.id, 'ingest-state'));
  const results = await ingest(sources, previousState, httpFetcher);
  let nextState = previousState;
  const events: NormalizedChangeEvent[] = [];
  const errors: string[] = [];
  for (const result of results) {
    nextState = result.next;
    events.push(...result.events);
    errors.push(...result.errors);
  }
  kvSet(db, repo.id, 'ingest-state', serializeIngestState(nextState));
  storeEvidence(db, repo.id, nextState.snapshots);
  storeEvidence(db, repo.id, Object.values(nextState.latest));

  report(75, 'matching changes to call sites');
  let inserted = 0;
  let impactCount = 0;
  for (const event of events) {
    const impacts = matchImpacts(inventoryContracts.contracts, event.drift);
    impactCount += impacts.length;
    if (insertEvent(db, repo, event, impacts)) inserted += 1;
  }

  const now = nowIso();
  const allNotes = [...errors, ...discoveryWarnings.map((w) => `discovery: ${w}`)];
  const status = errors.length > 0 ? 'degraded' : (discoveryWarnings.length > 0 ? 'ok' : 'ok');
  db.prepare('UPDATE repos SET last_synced_at = ?, last_sync_status = ?, last_sync_error = ? WHERE id = ?')
    .run(now, status, allNotes.length > 0 ? allNotes.slice(0, 5).join('; ') : null, repo.id);

  report(95, 'recording evidence');
  return {
    repoId: repo.id,
    filesScanned: files.length,
    contracts: inventoryContracts.contracts.length,
    events: inserted,
    breaking: events.filter((event) => severityOf(event) === 'breaking').length,
    impacts: impactCount,
    sources: sources.length,
  };
}

export function syncArtifactsDir(config: WebConfig, repoId: string): string {
  return artifactsDir(config, repoId);
}
