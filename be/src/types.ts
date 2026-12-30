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
  | 'spec-file'
  | 'route';

export type Confidence = 'definite' | 'probable' | 'unresolved';
export type Direction = 'outbound' | 'inbound' | 'unknown';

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
  /** How certain the finding is: definite usage, probable signal, or unresolved dynamic. */
  confidence: Confidence;
  /** Whether the integration is outbound, inbound, or unknown. */
  direction: Direction;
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

export interface IntegrationEvidence {
  file: string;
  line: number;
  pattern: Pattern;
  detail: string;
  snippet: string;
  confidence: Confidence;
}

export interface NormalizedIntegration {
  id: string;
  provider: string;
  recognized: boolean;
  host: string | null;
  type: Pattern;
  direction: Direction;
  target: string | null;
  method: string | null;
  path: string | null;
  packageName: string | null;
  version: string | null;
  confidence: Confidence;
  confidenceReason: string;
  unresolvedReason: string | null;
  evidence: IntegrationEvidence[];
}

export interface Inventory {
  repo: string;
  scannedAt: string;
  state: RepoState;
  filesScanned: number;
  providers: ProviderUsage[];
  findings: Finding[];
  counts: Record<string, number>;
  integrations?: NormalizedIntegration[];
}

export interface ScanOptions {
  /** Extra directory names to skip, on top of the built-in list. */
  skip?: readonly string[];
  /** Hard cap on bytes read per file. */
  maxFileBytes?: number;
}
