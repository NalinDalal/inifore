import type {
  DriftEvent,
  EvidenceSnapshot,
  Fetcher,
  IngestResult,
  IngestState,
  NormalizedChangeEvent,
  WatchSource,
} from './types.ts';
import { parseSpec, diffSpec } from './specDiff.ts';
import { diffText } from './textDiff.ts';
import { latestFor, makeSnapshot, recordSnapshot, refOf, signalFor } from './evidence.ts';

export interface RegistryLikeSource extends WatchSource {
  provider: string;
  label?: string;
}

/**
 * Deterministically ingest provider sources. Stores timestamped raw snapshots
 * with deduplication and emits normalized change events with before/after evidence.
 * No LLM. No mutation of input state.
 */
export async function ingest(
  sources: readonly RegistryLikeSource[],
  state: IngestState,
  fetcher: Fetcher,
  now: () => string = () => new Date().toISOString(),
): Promise<IngestResult[]> {
  const byProvider = groupByProvider(sources);
  const results: IngestResult[] = [];

  for (const [provider, providerSources] of byProvider) {
    let next = state;
    const events: NormalizedChangeEvent[] = [];
    const errors: string[] = [];
    const unchanged: string[] = [];
    let snapshotsStored = 0;
    let deduped = 0;

    for (const source of providerSources) {
      const previous = latestFor(next, source.id);
      const fetchedAt = now();
      const result = await fetcher(source.url, previous?.etag ?? null);

      if (result.status === 0) {
        errors.push(`${source.id}: fetch failed`);
        continue;
      }
      if (result.status === 304) {
        unchanged.push(source.id);
        continue;
      }
      if (result.status !== 200 || result.body === null) {
        errors.push(`${source.id}: unexpected status ${result.status}`);
        continue;
      }

      const snapshot = makeSnapshot({
        sourceId: source.id,
        provider,
        sourceKind: source.kind,
        url: source.url,
        body: result.body,
        fetchedAt,
        etag: result.etag,
        signal: signalFor(source.kind),
      });

      if (previous && previous.hash === snapshot.hash) {
        // Content unchanged despite 200; refresh latest etag/fetchedAt but don't store dup.
        const recorded = recordSnapshot(next, { ...previous, etag: result.etag ?? previous.etag, fetchedAt });
        next = recorded.state;
        unchanged.push(source.id);
        continue;
      }

      const recorded = recordSnapshot(next, snapshot);
      next = recorded.state;
      if (recorded.stored) snapshotsStored += 1;
      if (recorded.deduped) deduped += 1;

      if (previous && previous.hash !== snapshot.hash) {
        events.push(buildEvent(provider, source, previous, snapshot));
      }
      // First time seeing a source: snapshot stored as evidence, no change event.
    }

    results.push({ provider, events, snapshotsStored, deduped, unchanged, errors, next });
    state = next;
  }

  return results;
}

export function buildEvent(
  provider: string,
  source: WatchSource,
  before: EvidenceSnapshot,
  after: EvidenceSnapshot,
): NormalizedChangeEvent {
  const drift = diffEvidence(source, before.body, after.body);
  const summary = summarize(source, drift);
  return {
    id: `${source.id}#${before.hash.slice(0, 12)}..${after.hash.slice(0, 12)}`,
    provider,
    sourceId: source.id,
    sourceKind: source.kind,
    signal: after.signal,
    detectedAt: after.fetchedAt,
    status: 'new',
    summary,
    before: refOf(before),
    after: refOf(after),
    drift,
    citations: unique([before.url, after.url]),
  };
}

function diffEvidence(source: WatchSource, before: string, after: string): DriftEvent[] {
  if (source.kind === 'spec') {
    const beforeSpec = parseSpec(before);
    const afterSpec = parseSpec(after);
    if (beforeSpec && afterSpec) return diffSpec(source.id, beforeSpec, afterSpec);
  }
  if (source.kind === 'changelog' || source.kind === 'docs' || source.kind === 'release') {
    return diffText(source.id, before, after);
  }
  // Unknown kind: try spec, fall back to text.
  const beforeSpec = parseSpec(before);
  const afterSpec = parseSpec(after);
  if (beforeSpec && afterSpec) return diffSpec(source.id, beforeSpec, afterSpec);
  return diffText(source.id, before, after);
}

function summarize(source: WatchSource, drift: DriftEvent[]): string {
  if (drift.length === 0) return `${source.id} changed (no structural diff extracted)`;
  const breaking = drift.filter((event) => event.kind === 'breaking').length;
  const warnings = drift.filter((event) => event.kind === 'warning').length;
  const infos = drift.filter((event) => event.kind === 'info').length;
  const parts = [
    breaking > 0 ? `${breaking} breaking` : null,
    warnings > 0 ? `${warnings} warning` : null,
    infos > 0 ? `${infos} info` : null,
  ].filter((part): part is string => part !== null);
  const head = parts.length > 0 ? parts.join(', ') : `${drift.length} change(s)`;
  return `${source.id}: ${head}`;
}

function groupByProvider(sources: readonly RegistryLikeSource[]): Map<string, RegistryLikeSource[]> {
  const out = new Map<string, RegistryLikeSource[]>();
  for (const source of sources) {
    const key = source.provider || 'unknown';
    const list = out.get(key) ?? [];
    list.push(source);
    out.set(key, list);
  }
  return out;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

export interface ManualEvidenceInput {
  provider: string;
  sourceId: string;
  url: string;
  kind: WatchSource['kind'];
  signal: EvidenceSnapshot['signal'];
  body: string;
  fetchedAt: string;
}

/** Record externally supplied evidence (webhook payload, runtime probe, manual capture). */
export function ingestManual(
  state: IngestState,
  input: ManualEvidenceInput,
): { state: IngestState; event: NormalizedChangeEvent | null; snapshot: EvidenceSnapshot; stored: boolean; deduped: boolean } {
  const previous = latestFor(state, input.sourceId);
  const snapshot = makeSnapshot({
    sourceId: input.sourceId,
    provider: input.provider,
    sourceKind: input.kind,
    url: input.url,
    body: input.body,
    fetchedAt: input.fetchedAt,
    etag: null,
    signal: input.signal,
  });
  const recorded = recordSnapshot(state, snapshot);
  if (previous && previous.hash !== snapshot.hash) {
    const source: WatchSource = { id: input.sourceId, url: input.url, kind: input.kind };
    return { ...recorded, snapshot, event: buildEvent(input.provider, source, previous, snapshot) };
  }
  return { ...recorded, snapshot, event: null };
}
