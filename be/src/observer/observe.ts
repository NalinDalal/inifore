import type { Baseline, DriftEvent, Fetcher, ObserveResult, WatchSource } from './types.ts';
import { hashContent, snapshotFor, storeSource } from './baseline.ts';
import { parseSpec, diffSpec } from './specDiff.ts';
import { diffText } from './textDiff.ts';

/**
 * Polls every source once against the stored baseline, returns the drift
 * events plus the baseline as it should look after this run. Nothing is
 * written here, the caller decides whether to keep the new baseline.
 */
export async function observe(
  sources: readonly WatchSource[],
  baseline: Baseline,
  fetcher: Fetcher,
  now: () => string = () => new Date().toISOString(),
): Promise<ObserveResult> {
  const events: DriftEvent[] = [];
  const established: string[] = [];
  const unchanged: string[] = [];
  const changed: string[] = [];
  let next = baseline;

  for (const source of sources) {
    const previous = snapshotFor(baseline, source);
    const result = await fetcher(source.url, previous?.etag ?? null);

    if (result.status === 0) {
      events.push({
        source: source.id,
        kind: 'warning',
        category: 'content',
        path: source.url,
        before: null,
        after: null,
        detail: 'fetch failed, source not checked',
      });
      continue;
    }
    if (result.status === 304 && previous) {
      unchanged.push(source.id);
      next = storeSource(next, source.id, {
        ...previous,
        etag: result.etag ?? previous.etag,
        fetchedAt: now(),
      });
      continue;
    }
    if (result.status !== 200 || result.body === null) {
      events.push({
        source: source.id,
        kind: 'warning',
        category: 'content',
        path: source.url,
        before: null,
        after: String(result.status),
        detail: 'unexpected status from source',
      });
      continue;
    }

    const hash = hashContent(result.body);
    if (previous && previous.hash === hash) {
      unchanged.push(source.id);
      next = storeSource(next, source.id, {
        ...previous,
        etag: result.etag ?? previous.etag,
        fetchedAt: now(),
      });
      continue;
    }

    if (!previous) {
      established.push(source.id);
    } else {
      changed.push(source.id);
      events.push(...compare(source, previous.body, result.body));
    }

    next = storeSource(next, source.id, {
      url: source.url,
      kind: source.kind,
      etag: result.etag,
      hash,
      body: result.body,
      fetchedAt: now(),
    });
  }

  return { events, next, established, unchanged, changed };
}

function compare(
  source: WatchSource,
  before: string,
  after: string,
): DriftEvent[] {
  if (source.kind === 'changelog') return diffText(source.id, before, after);

  const beforeSpec = parseSpec(before);
  const afterSpec = parseSpec(after);
  if (beforeSpec && afterSpec) return diffSpec(source.id, beforeSpec, afterSpec);

  return diffText(source.id, before, after);
}
