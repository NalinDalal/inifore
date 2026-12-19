/** Consumption pattern a finding belongs to. Mirrors the DriftLock taxonomy. */
export type Pattern =
  | 'direct-http'
  | 'sdk'
  | 'generated-client'
  | 'graphql'
  | 'rpc'
  | 'webhook'
  | 'streaming'
  | 'env-var'
  | 'spec-file';

export interface Finding {
  pattern: Pattern;
  /** Path relative to the scanned repo root. */
  file: string;
  line: number;
  /** Trimmed source line, capped so reports stay readable. */
  snippet: string;
  /** Provider name when the target could be attributed. */
  provider: string | null;
  /** URL, package name, route, or env var name. */
  target: string | null;
  detail: string;
}

export interface SourceFile {
  path: string;
  content: string;
  lines: string[];
}

export interface ProviderUsage {
  name: string;
  /** False when derived from an unrecognized host or package (no provider mapping). */
  recognized: boolean;
  changelog: string | null;
  spec: string | null;
  patterns: Pattern[];
  findings: Finding[];
}

export interface RepoState {
  head: string | null;
  dirty: boolean | null;
  branch: string | null;
}

export interface Inventory {
  repo: string;
  scannedAt: string;
  state: RepoState;
  filesScanned: number;
  providers: ProviderUsage[];
  findings: Finding[];
  counts: Record<string, number>;
}

export interface ScanOptions {
  /** Extra directory names to skip, on top of the built-in list. */
  skip?: readonly string[];
  /** Hard cap on bytes read per file. */
  maxFileBytes?: number;
}
