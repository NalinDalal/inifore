import type { ModelAdapter } from '../../agent/model/types.ts';

export type AiMode = 'managed' | 'byok';
export type AiProvider = 'openai' | 'anthropic' | 'openai_compatible';

export interface AiCredentialRecord {
  id: string;
  userId: string;
  repoId: string | null;
  provider: AiProvider;
  model: string;
  baseUrl: string | null;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  createdAt: string;
  updatedAt: string;
  /** Never serialized to the browser. Only used server-side after decryption. */
  apiKey?: string;
}

export interface WorkspaceAiSettings {
  mode: AiMode | null;
  managedModel: string | null;
}

export interface UsageContext {
  userId: string;
  repoId: string | null;
  driftId: string | null;
  stage: 'investigate' | 'remediate' | 'test';
}

export interface ResolvedAi {
  mode: AiMode | 'legacy_env';
  provider: string;
  model: string;
  adapter: ModelAdapter;
  credentialId: string | null;
  /** Managed runs enforce server-side daily limits; BYOK runs are unmetered by DriftLock. */
  enforceLimits: boolean;
}

export interface AiUsageSummary {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  failures: number;
  limits: {
    dailyTokenLimit: number;
    dailyRunLimit: number;
    dailyCostLimitUsd: number | null;
  } | null;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  status: number | null;
}
