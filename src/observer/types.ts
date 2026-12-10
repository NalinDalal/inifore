/** Severity of a drift event: breaking changes need a human now. */
export type DriftKind = 'breaking' | 'warning' | 'info';

export type SourceKind = 'spec' | 'changelog';

export interface WatchSource {
  /** Stable id, usually `Provider:kind`. */
  id: string;
  url: string;
  kind: SourceKind;
}

export interface DriftEvent {
  source: string;
  kind: DriftKind;
  category: 'endpoint' | 'parameter' | 'schema' | 'changelog' | 'content';
  /** Endpoint, property path, or source url the change applies to. */
  path: string;
  before: string | null;
  after: string | null;
  detail: string;
}

export interface SourceSnapshot {
  url: string;
  kind: SourceKind;
  etag: string | null;
  hash: string;
  body: string;
  fetchedAt: string;
}

export interface Baseline {
  version: 1;
  updatedAt: string;
  sources: Record<string, SourceSnapshot>;
}

export interface FetchResult {
  status: number;
  body: string | null;
  etag: string | null;
}

/** Injectable so tests never touch the network. */
export type Fetcher = (url: string, etag: string | null) => Promise<FetchResult>;

export interface ObserveResult {
  events: DriftEvent[];
  next: Baseline;
  established: string[];
  unchanged: string[];
  changed: string[];
}
