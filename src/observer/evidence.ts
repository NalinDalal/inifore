import type {
  EvidenceRef,
  EvidenceSnapshot,
  IngestState,
  SignalKind,
  SourceKind,
} from './types.ts';
import { hashContent } from './baseline.ts';

const DEFAULT_LIMIT = 500;

export function emptyIngestState(): IngestState {
  return { version: 1, updatedAt: new Date(0).toISOString(), latest: {}, snapshots: [] };
}

export function parseIngestState(text: string | null): IngestState {
  if (!text) return emptyIngestState();
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || parsed.version !== 1) return emptyIngestState();
    const latest = isRecord(parsed.latest) ? (parsed.latest as Record<string, EvidenceSnapshot>) : {};
    const snapshots = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter(isSnapshot)
      : [];
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(0).toISOString(),
      latest,
      snapshots,
    };
  } catch {
    return emptyIngestState();
  }
}

export function serializeIngestState(state: IngestState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

export function snapshotId(sourceId: string, hash: string): string {
  return `${sourceId}#${hash}`;
}

export function signalFor(kind: SourceKind): SignalKind {
  if (kind === 'spec') return 'spec';
  if (kind === 'release' || kind === 'changelog' || kind === 'docs') return 'announcement';
  return 'announcement';
}

export function makeSnapshot(input: {
  sourceId: string;
  provider: string;
  sourceKind: SourceKind;
  url: string;
  body: string;
  fetchedAt: string;
  etag: string | null;
  signal?: SignalKind;
}): EvidenceSnapshot {
  const hash = hashContent(input.body);
  return {
    id: snapshotId(input.sourceId, hash),
    sourceId: input.sourceId,
    provider: input.provider,
    sourceKind: input.sourceKind,
    signal: input.signal ?? signalFor(input.sourceKind),
    url: input.url,
    fetchedAt: input.fetchedAt,
    etag: input.etag,
    hash,
    body: input.body,
  };
}

export function refOf(snapshot: EvidenceSnapshot): EvidenceRef {
  return {
    snapshotId: snapshot.id,
    hash: snapshot.hash,
    fetchedAt: snapshot.fetchedAt,
    url: snapshot.url,
  };
}

/** Dedup by snapshot id (source+hash). Keeps latest map updated. */
export function recordSnapshot(
  state: IngestState,
  snapshot: EvidenceSnapshot,
  limit = DEFAULT_LIMIT,
): { state: IngestState; stored: boolean; deduped: boolean } {
  const exists = state.snapshots.some((entry) => entry.id === snapshot.id)
    || state.latest[snapshot.sourceId]?.id === snapshot.id;
  const latest = { ...state.latest, [snapshot.sourceId]: snapshot };
  if (exists) {
    return {
      state: { ...state, updatedAt: snapshot.fetchedAt, latest },
      stored: false,
      deduped: true,
    };
  }
  const snapshots = [...state.snapshots, snapshot];
  const capped = snapshots.length > limit ? snapshots.slice(snapshots.length - limit) : snapshots;
  return {
    state: {
      version: 1,
      updatedAt: snapshot.fetchedAt,
      latest,
      snapshots: capped,
    },
    stored: true,
    deduped: false,
  };
}

export function latestFor(state: IngestState, sourceId: string): EvidenceSnapshot | null {
  const found = state.latest[sourceId];
  return found && found.hash ? found : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSnapshot(value: unknown): value is EvidenceSnapshot {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.sourceId === 'string'
    && typeof value.provider === 'string'
    && typeof value.hash === 'string'
    && typeof value.body === 'string'
    && typeof value.fetchedAt === 'string';
}
