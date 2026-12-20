import { createHash } from 'node:crypto';
import type { Baseline, SourceSnapshot, WatchSource } from './types.ts';

export function emptyBaseline(): Baseline {
  return { version: 1, updatedAt: new Date(0).toISOString(), sources: {} };
}

export function hashContent(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

/** Tolerates a missing or corrupt baseline, a scan must never crash on it. */
export function parseBaseline(text: string | null): Baseline {
  if (!text) return emptyBaseline();
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || parsed.version !== 1) return emptyBaseline();
    if (!isRecord(parsed.sources)) return emptyBaseline();
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string'
        ? parsed.updatedAt
        : new Date(0).toISOString(),
      sources: parsed.sources as Baseline['sources'],
    };
  } catch {
    return emptyBaseline();
  }
}

export function serializeBaseline(baseline: Baseline): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

/** Returns a new baseline with the snapshot stored, input stays untouched. */
export function storeSource(
  baseline: Baseline,
  id: string,
  snapshot: SourceSnapshot,
): Baseline {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    sources: { ...baseline.sources, [id]: snapshot },
  };
}

export function snapshotFor(
  baseline: Baseline,
  source: WatchSource,
): SourceSnapshot | null {
  const found = baseline.sources[source.id];
  if (found && found.hash) return found;
  // `init` keys snapshots by provider:kind while `observe --watch=<url>`
  // derives the source id from the URL. Match on URL+kind so both paths
  // share one baseline instead of silently re-establishing.
  for (const snapshot of Object.values(baseline.sources)) {
    if (snapshot && snapshot.hash && snapshot.url === source.url && snapshot.kind === source.kind) {
      return snapshot;
    }
  }
  return null;
}

/** Response bodies keyed by source id, for shape lookups after a diff. */
export function bodiesOf(baseline: Baseline): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, snapshot] of Object.entries(baseline.sources)) {
    if (typeof snapshot?.body === 'string') out[id] = snapshot.body;
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
