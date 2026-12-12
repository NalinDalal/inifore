/** Severity of a drift event: breaking changes need a human now. */
export type DriftKind = 'breaking' | 'warning' | 'info';

export type SourceKind = 'spec' | 'changelog' | 'docs' | 'release';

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

/** The three evidence signals. Announcement/spec can be polled; runtime is observed behavior. */
export type SignalKind = 'announcement' | 'spec' | 'runtime';

export interface EvidenceSnapshot {
  /** Stable id: source id + content hash. */
  id: string;
  sourceId: string;
  provider: string;
  sourceKind: SourceKind;
  signal: SignalKind;
  url: string;
  fetchedAt: string;
  etag: string | null;
  hash: string;
  /** Raw bytes as UTF-8 text; this is the evidence record. */
  body: string;
}

export interface EvidenceRef {
  snapshotId: string;
  hash: string;
  fetchedAt: string;
  url: string;
}

export type ChangeStatus = 'new' | 'acknowledged';

export interface NormalizedChangeEvent {
  id: string;
  provider: string;
  sourceId: string;
  sourceKind: SourceKind;
  signal: SignalKind;
  detectedAt: string;
  status: ChangeStatus;
  /** Human/agent-readable summary, deterministic from evidence. */
  summary: string;
  before: EvidenceRef | null;
  after: EvidenceRef;
  /** Structural/prose drift extracted deterministically from before/after. */
  drift: DriftEvent[];
  /** Source URLs cited as evidence. */
  citations: string[];
}

export interface IngestState {
  version: 1;
  updatedAt: string;
  /** Latest seen snapshot per source. */
  latest: Record<string, EvidenceSnapshot>;
  /** Deduped snapshot history, newest last, capped by caller. */
  snapshots: EvidenceSnapshot[];
}

export interface IngestResult {
  provider: string;
  events: NormalizedChangeEvent[];
  snapshotsStored: number;
  deduped: number;
  unchanged: string[];
  errors: string[];
  next: IngestState;
}

export interface RepoMapping {
  name: string;
  path: string;
  /** Provider names this repo depends on; empty means "consider all". */
  providers?: string[];
}

export interface InvestigationDecision {
  repo: string;
  eventId: string;
  provider: string;
  classification: 'not_affected' | 'potentially_affected' | 'affected';
  confidence: 'high' | 'medium' | 'low';
  summary: string;
  /** Evidence citations the agent relied on. */
  citations: string[];
  /** Files/symbols the agent identified as impacted. */
  impactedFiles: string[];
  /** Suggested next action; only affected should trigger remediation. */
  nextAction: 'none' | 'monitor' | 'remediate';
}

export interface InvestigationRecord {
  version: 1;
  investigatedAt: string;
  event: NormalizedChangeEvent;
  decisions: InvestigationDecision[];
}
