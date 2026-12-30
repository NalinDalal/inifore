import type { DriftRow, InvestigationRow, JobRow, PullRequestRow, RemediationRow, RepoRow } from './db.ts';

/**
 * DTO types for API responses. The backend maps database rows to these
 * narrow shapes before anything reaches a client.
 */
export type DriftView = Pick<DriftRow,
  'id' | 'repo_id' | 'provider' | 'severity' | 'detected_at' | 'source_kind' | 'source_id' | 'summary' | 'payload' | 'impacts'>;

export type RepoView = Pick<RepoRow,
  'id' | 'full_name' | 'source' | 'default_branch' | 'monitoring' | 'workspace' | 'created_at'
  | 'last_synced_at' | 'last_sync_status' | 'last_sync_error'
  | 'test_cmd' | 'agent_cmd' | 'agent_provider' | 'agent_model' | 'agent_timeout_ms' | 'max_rounds' | 'provider_override'>;

export interface RepoSummaryView {
  repo: RepoView;
  providers: string[];
  sources: number;
  changes: number;
  breaking: number;
}

export interface DriftListItemView {
  drift: DriftView;
  repo: RepoView;
  investigationStatus: string | null;
  classification: string | null;
  remediationStatus: string | null;
  hasPr: boolean;
}

export type JobView = Pick<JobRow, 'id' | 'type' | 'status' | 'progress' | 'message' | 'error' | 'attempt' | 'max_attempts' | 'created_at'>;

export type InvestigationView = Pick<InvestigationRow,
  'status' | 'classification' | 'confidence' | 'summary' | 'decision' | 'verified_locations' | 'run_meta' | 'error' | 'log_path'>;

export type RemediationView = Pick<RemediationRow,
  'status' | 'report' | 'diff' | 'changed_files' | 'error' | 'run_meta' | 'agent_cmd'>;

export type PullRequestView = Pick<PullRequestRow, 'status' | 'state' | 'url' | 'number' | 'branch' | 'title' | 'error' | 'updated_at'>;

/** The only configuration fields clients may see. Secrets reduced to presence flags. */
export interface SettingsConfigView {
  production: boolean;
  publicUrl: string;
  host: string;
  port: number;
  dataDir: string;
  allowLocalAuth: boolean;
  allowLocalRepos: boolean;
  jobTimeoutMs: number;
  testCmd: string;
  agentCmd: string | null;
  agentTimeoutMs: number;
  github: {
    appId: boolean;
    appSlug: boolean;
    privateKey: boolean;
    oauthClient: boolean;
    webhookSecret: boolean;
  };
}
