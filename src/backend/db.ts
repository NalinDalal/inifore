import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export type Database = DatabaseSync;

export interface UserRow {
  id: string;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface SessionRow {
  id: string;
  user_id: string;
  created_at: string;
  expires_at: string;
}

export interface InstallationRow {
  id: string;
  user_id: string;
  installation_id: number;
  account_login: string;
  account_type: string;
  created_at: string;
  revoked_at: string | null;
}

export interface RepoRow {
  id: string;
  user_id: string;
  installation_id: string | null;
  source: 'local' | 'github';
  owner: string;
  name: string;
  full_name: string;
  workspace: string;
  default_branch: string | null;
  monitoring: number;
  created_at: string;
  removed_at: string | null;
  last_synced_at: string | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
  test_cmd: string | null;
  agent_cmd: string | null;
  agent_provider: string | null;
  agent_model: string | null;
  agent_timeout_ms: number | null;
  max_rounds: number | null;
  provider_override: string | null;
}

export interface RepoSourceRow {
  id: string;
  repo_id: string;
  provider: string;
  kind: 'spec' | 'changelog' | 'docs' | 'release';
  label: string;
  url: string;
  origin: 'registry' | 'custom';
  created_at: string;
}

export interface DriftRow {
  id: string;
  repo_id: string;
  user_id: string;
  provider: string;
  event_key: string;
  source_id: string;
  source_kind: string;
  summary: string;
  severity: 'breaking' | 'warning' | 'info';
  detected_at: string;
  payload: string;
  impacts: string;
  created_at: string;
}

export interface InvestigationRow {
  id: string;
  drift_id: string;
  repo_id: string;
  user_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'needs_review' | 'discovering' | 'failed';
  classification: 'not_affected' | 'potentially_affected' | 'affected' | null;
  confidence: 'high' | 'medium' | 'low' | null;
  summary: string | null;
  impacted_files: string;
  decision: string | null;
  packet_path: string | null;
  log_path: string | null;
  run_meta: string | null;
  verified_locations: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface RemediationRow {
  id: string;
  drift_id: string;
  investigation_id: string;
  repo_id: string;
  user_id: string;
  status: 'queued' | 'running' | 'proven' | 'not_proven' | 'failed' | 'verifying';
  report: string | null;
  diff: string | null;
  changed_files: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface PullRequestRow {
  id: string;
  remediation_id: string;
  repo_id: string;
  user_id: string;
  status: 'queued' | 'creating' | 'created' | 'failed' | 'awaiting_review';
  url: string | null;
  number: number | null;
  branch: string | null;
  title: string | null;
  state: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobRow {
  id: string;
  user_id: string;
  type: 'sync_repo' | 'investigate' | 'remediate' | 'dispatch_runner' | 'create_pr' | 'refresh_pr';
  status: 'queued' | 'running' | 'succeeded' | 'discovering' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  payload: string;
  result: string | null;
  error: string | null;
  attempt: number;
  max_attempts: number;
  dedupe_key: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  heartbeat_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE,
  name TEXT,
  email TEXT,
  avatar_url TEXT,
  github_id TEXT UNIQUE,
  oauth_token TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS installations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id INTEGER NOT NULL,
  account_login TEXT NOT NULL,
  account_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE(user_id, installation_id)
);

CREATE TABLE IF NOT EXISTS repos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  installation_id TEXT REFERENCES installations(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL,
  workspace TEXT NOT NULL,
  default_branch TEXT,
  monitoring INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  removed_at TEXT,
  last_synced_at TEXT,
  last_sync_status TEXT,
  last_sync_error TEXT,
  test_cmd TEXT,
  agent_cmd TEXT,
  agent_provider TEXT,
  agent_model TEXT,
  agent_timeout_ms INTEGER,
  max_rounds INTEGER,
  provider_override TEXT,
  UNIQUE(user_id, full_name)
);
CREATE INDEX IF NOT EXISTS repos_user ON repos(user_id);

CREATE TABLE IF NOT EXISTS repo_sources (
  id TEXT PRIMARY KEY,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  origin TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(repo_id, url)
);
CREATE INDEX IF NOT EXISTS repo_sources_repo ON repo_sources(repo_id);

CREATE TABLE IF NOT EXISTS repo_kv (
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo_id, key)
);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  hash TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  url TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_repo ON evidence(repo_id, source_id);

CREATE TABLE IF NOT EXISTS drift_events (
  id TEXT PRIMARY KEY,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  severity TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  impacts TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(repo_id, event_key)
);
CREATE INDEX IF NOT EXISTS drift_user ON drift_events(user_id, detected_at DESC);

CREATE TABLE IF NOT EXISTS investigations (
  id TEXT PRIMARY KEY,
  drift_id TEXT NOT NULL UNIQUE REFERENCES drift_events(id) ON DELETE CASCADE,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  classification TEXT,
  confidence TEXT,
  summary TEXT,
  impacted_files TEXT NOT NULL DEFAULT '[]',
  decision TEXT,
  packet_path TEXT,
  log_path TEXT,
  run_meta TEXT,
  verified_locations TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS investigations_user ON investigations(user_id);

CREATE TABLE IF NOT EXISTS remediations (
  id TEXT PRIMARY KEY,
  drift_id TEXT NOT NULL UNIQUE REFERENCES drift_events(id) ON DELETE CASCADE,
  investigation_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  report TEXT,
  diff TEXT,
  changed_files TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  agent_cmd TEXT,
  run_meta TEXT
);

CREATE TABLE IF NOT EXISTS pull_requests (
  id TEXT PRIMARY KEY,
  remediation_id TEXT NOT NULL UNIQUE REFERENCES remediations(id) ON DELETE CASCADE,
  repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  url TEXT,
  number INTEGER,
  branch TEXT,
  title TEXT,
  state TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  result TEXT,
  error TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  heartbeat_at TEXT
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created_at);
CREATE INDEX IF NOT EXISTS jobs_dedupe ON jobs(dedupe_key, status);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  agent_cmd TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  delivery TEXT UNIQUE,
  event TEXT NOT NULL,
  action TEXT,
  received_at TEXT NOT NULL
);

-- Hosted AI credentials: workspace-scoped (user_id), optionally narrowed to a repo.
-- api_key stores AES-256-GCM ciphertext only; never plaintext.
CREATE TABLE IF NOT EXISTS ai_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_id TEXT REFERENCES repos(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  base_url TEXT,
  api_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_tested_at TEXT,
  last_test_status TEXT
);
CREATE INDEX IF NOT EXISTS ai_credentials_user ON ai_credentials(user_id, repo_id);

CREATE TABLE IF NOT EXISTS workspace_ai_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  managed_model TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_id TEXT REFERENCES repos(id) ON DELETE SET NULL,
  drift_id TEXT,
  stage TEXT NOT NULL,
  mode TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_usage_user_day ON ai_usage(user_id, created_at);

-- DriftLock API keys are NOT LLM credentials. Only the SHA-256 hash is stored.
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS api_keys_user ON api_keys(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_events_user ON audit_events(user_id, created_at DESC);
`;

export function openDatabase(path: string): Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  // forward migrations (safe, additive)
  ensureColumn(db, 'investigations', 'failure_category', 'failure_category TEXT');
  ensureColumn(db, 'investigations', 'failure_stage', 'failure_stage TEXT');
  ensureColumn(db, 'remediations', 'failure_category', 'failure_category TEXT');
  ensureColumn(db, 'remediations', 'failure_stage', 'failure_stage TEXT');
  ensureColumn(db, 'remediations', 'agent_cmd', 'agent_cmd TEXT');
  ensureColumn(db, 'remediations', 'run_meta', 'run_meta TEXT');
  ensureColumn(db, 'repos', 'test_cmd', 'test_cmd TEXT');
  ensureColumn(db, 'repos', 'agent_cmd', 'agent_cmd TEXT');
  ensureColumn(db, 'repos', 'agent_provider', 'agent_provider TEXT');
  ensureColumn(db, 'repos', 'agent_model', 'agent_model TEXT');
  ensureColumn(db, 'repos', 'agent_timeout_ms', 'agent_timeout_ms INTEGER');
  ensureColumn(db, 'repos', 'max_rounds', 'max_rounds INTEGER');
  ensureColumn(db, 'repos', 'provider_override', 'provider_override TEXT');
  return db;
}

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url').toLowerCase()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function withTransaction<T>(db: Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function ensureColumn(
  db: Database,
  table: string,
  column: string,
  definition: string
): void {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch (e) {
    // Column may already exist; ignore if it does
  }
}

export function getRepoForUser(db: Database, userId: string, repoId: string): RepoRow | null {
  const row = db.prepare('SELECT * FROM repos WHERE id = ? AND user_id = ? AND removed_at IS NULL').get(repoId, userId);
  return row ? toRepo(row) : null;
}

export function getDriftForUser(db: Database, userId: string, driftId: string): DriftRow | null {
  const row = db.prepare('SELECT * FROM drift_events WHERE id = ? AND user_id = ?').get(driftId, userId);
  return row ? toDrift(row) : null;
}

export function listRepos(db: Database, userId: string): RepoRow[] {
  return db.prepare("SELECT * FROM repos WHERE user_id = ? AND removed_at IS NULL ORDER BY created_at DESC").all(userId).map(toRepo);
}

export function listRepoSources(db: Database, repoId: string): RepoSourceRow[] {
  return db.prepare('SELECT * FROM repo_sources WHERE repo_id = ? ORDER BY provider, kind, label').all(repoId).map(toSource);
}

export function getInvestigationForDrift(db: Database, driftId: string): InvestigationRow | null {
  const row = db.prepare('SELECT * FROM investigations WHERE drift_id = ?').get(driftId);
  return row ? toInvestigation(row) : null;
}

export function getRemediationForDrift(db: Database, driftId: string): RemediationRow | null {
  const row = db.prepare('SELECT * FROM remediations WHERE drift_id = ?').get(driftId);
  return row ? toRemediation(row) : null;
}

export function getJob(db: Database, jobId: string): JobRow | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  return row ? toJob(row) : null;
}

export function getPullRequestForDrift(db: Database, driftId: string): PullRequestRow | null {
  const row = db.prepare(`
    SELECT pr.* FROM pull_requests pr
    JOIN remediations rem ON rem.id = pr.remediation_id
    WHERE rem.drift_id = ?
  `).get(driftId);
  return row ? toPullRequest(row) : null;
}

export function toRepo(row: Record<string, unknown>): RepoRow {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    installation_id: row.installation_id === null ? null : String(row.installation_id),
    source: row.source === 'github' ? 'github' : 'local',
    owner: String(row.owner),
    name: String(row.name),
    full_name: String(row.full_name),
    workspace: String(row.workspace),
    default_branch: row.default_branch === null ? null : String(row.default_branch),
    monitoring: Number(row.monitoring),
    created_at: String(row.created_at),
    removed_at: row.removed_at === null ? null : String(row.removed_at),
    last_synced_at: row.last_synced_at === null || row.last_synced_at === undefined ? null : String(row.last_synced_at),
    last_sync_status: row.last_sync_status === null || row.last_sync_status === undefined ? null : String(row.last_sync_status),
    last_sync_error: row.last_sync_error === null || row.last_sync_error === undefined ? null : String(row.last_sync_error),
    test_cmd: row.test_cmd === null || row.test_cmd === undefined ? null : String(row.test_cmd),
    agent_cmd: row.agent_cmd === null || row.agent_cmd === undefined ? null : String(row.agent_cmd),
    agent_provider: row.agent_provider === null || row.agent_provider === undefined ? null : String(row.agent_provider),
    agent_model: row.agent_model === null || row.agent_model === undefined ? null : String(row.agent_model),
    agent_timeout_ms: row.agent_timeout_ms === null || row.agent_timeout_ms === undefined ? null : Number(row.agent_timeout_ms),
    max_rounds: row.max_rounds === null || row.max_rounds === undefined ? null : Number(row.max_rounds),
    provider_override: row.provider_override === null || row.provider_override === undefined ? null : String(row.provider_override),
  };
}

export function toSource(row: Record<string, unknown>): RepoSourceRow {
  const kind = row.kind;
  return {
    id: String(row.id),
    repo_id: String(row.repo_id),
    provider: String(row.provider),
    kind: kind === 'spec' || kind === 'changelog' || kind === 'docs' || kind === 'release' ? kind : 'spec',
    label: String(row.label),
    url: String(row.url),
    origin: row.origin === 'registry' ? 'registry' : 'custom',
    created_at: String(row.created_at),
  };
}

export function toDrift(row: Record<string, unknown>): DriftRow {
  const severity = row.severity;
  return {
    id: String(row.id),
    repo_id: String(row.repo_id),
    user_id: String(row.user_id),
    provider: String(row.provider),
    event_key: String(row.event_key),
    source_id: String(row.source_id),
    source_kind: String(row.source_kind),
    summary: String(row.summary),
    severity: severity === 'breaking' || severity === 'warning' ? severity : 'info',
    detected_at: String(row.detected_at),
    payload: String(row.payload),
    impacts: String(row.impacts),
    created_at: String(row.created_at),
  };
}

export function toInvestigation(row: Record<string, unknown>): InvestigationRow {
  const status = row.status;
  const classification = row.classification;
  const confidence = row.confidence;
  return {
    id: String(row.id),
    drift_id: String(row.drift_id),
    repo_id: String(row.repo_id),
    user_id: String(row.user_id),
    status: status === 'running' || status === 'succeeded' || status === 'needs_review' || status === 'failed' ? status : 'queued',
    classification: classification === 'not_affected' || classification === 'potentially_affected' || classification === 'affected' ? classification : null,
    confidence: confidence === 'high' || confidence === 'medium' || confidence === 'low' ? confidence : null,
    summary: row.summary === null ? null : String(row.summary),
    impacted_files: String(row.impacted_files),
    decision: row.decision === null ? null : String(row.decision),
    packet_path: row.packet_path === null ? null : String(row.packet_path),
    log_path: row.log_path === null ? null : String(row.log_path),
    run_meta: row.run_meta === null ? null : String(row.run_meta),
    verified_locations: String(row.verified_locations),
    error: row.error === null ? null : String(row.error),
    started_at: row.started_at === null ? null : String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    created_at: String(row.created_at),
  };
}

export function toRemediation(row: Record<string, unknown>): RemediationRow {
  const status = row.status;
  return {
    id: String(row.id),
    drift_id: String(row.drift_id),
    investigation_id: String(row.investigation_id),
    repo_id: String(row.repo_id),
    user_id: String(row.user_id),
    status: status === 'running' || status === 'proven' || status === 'not_proven' || status === 'failed' || status === 'verifying' ? status : 'queued',
    report: row.report === null ? null : String(row.report),
    diff: row.diff === null ? null : String(row.diff),
    changed_files: String(row.changed_files),
    error: row.error === null ? null : String(row.error),
    started_at: row.started_at === null ? null : String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    created_at: String(row.created_at),
  };
}

export function toPullRequest(row: Record<string, unknown>): PullRequestRow {
  const status = row.status;
  return {
    id: String(row.id),
    remediation_id: String(row.remediation_id),
    repo_id: String(row.repo_id),
    user_id: String(row.user_id),
    status: status === 'creating' || status === 'created' || status === 'failed' ? status : 'queued',
    url: row.url === null ? null : String(row.url),
    number: row.number === null ? null : Number(row.number),
    branch: row.branch === null ? null : String(row.branch),
    title: row.title === null ? null : String(row.title),
    state: row.state === null ? null : String(row.state),
    error: row.error === null ? null : String(row.error),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function toJob(row: Record<string, unknown>): JobRow {
  const status = row.status;
  const type = row.type;
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    type: type === 'sync_repo' || type === 'investigate' || type === 'remediate' || type === 'dispatch_runner' || type === 'create_pr' || type === 'refresh_pr' ? type : 'sync_repo',
    status: status === 'running' || status === 'succeeded' || status === 'failed' || status === 'cancelled' ? status : 'queued',
    progress: Number(row.progress),
    message: String(row.message),
    payload: String(row.payload),
    result: row.result === null ? null : String(row.result),
    error: row.error === null ? null : String(row.error),
    attempt: Number(row.attempt),
    max_attempts: Number(row.max_attempts),
    dedupe_key: row.dedupe_key === null ? null : String(row.dedupe_key),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    started_at: row.started_at === null ? null : String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    heartbeat_at: row.heartbeat_at === null ? null : String(row.heartbeat_at),
  };
}

export interface UserSettings {
  agent_cmd: string | null;
}

export function userSettings(db: Database, userId: string): UserSettings {
  const row = db.prepare('SELECT agent_cmd FROM user_settings WHERE user_id = ?').get(userId);
  return { agent_cmd: row && row.agent_cmd !== null ? String(row.agent_cmd) : null };
}

export function setUserAgentCmd(db: Database, userId: string, agentCmd: string | null): void {
  db.prepare(`
    INSERT INTO user_settings (user_id, agent_cmd, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET agent_cmd = excluded.agent_cmd, updated_at = excluded.updated_at
  `).run(userId, agentCmd, nowIso());
}

export function repoById(db: Database, repoId: string): RepoRow | null {
  const row = db.prepare('SELECT * FROM repos WHERE id = ? AND removed_at IS NULL').get(repoId);
  return row ? toRepo(row) : null;
}

export function installationRowByGithubId(db: Database, installationId: number): Record<string, unknown> | null {
  const row = db.prepare('SELECT * FROM installations WHERE installation_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get(installationId);
  return row ?? null;
}
