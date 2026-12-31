import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Temporary SQLite source fixtures for migration tests. These files live under
 * a test-owned temp directory; tests never touch the three real legacy files.
 */

const TABLE_DDL: Record<string, string> = {
  users: `CREATE TABLE users (
    id TEXT PRIMARY KEY,
    login TEXT NOT NULL UNIQUE,
    name TEXT,
    email TEXT,
    avatar_url TEXT,
    github_id TEXT UNIQUE,
    oauth_token TEXT,
    created_at TEXT NOT NULL
  )`,
  sessions: `CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  installations: `CREATE TABLE installations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    installation_id INTEGER NOT NULL,
    account_login TEXT NOT NULL,
    account_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    UNIQUE(user_id, installation_id)
  )`,
  repos: `CREATE TABLE repos (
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
  )`,
  repo_sources: `CREATE TABLE repo_sources (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    url TEXT NOT NULL,
    origin TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(repo_id, url)
  )`,
  repo_kv: `CREATE TABLE repo_kv (
    repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (repo_id, key)
  )`,
  evidence: `CREATE TABLE evidence (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    kind TEXT NOT NULL,
    hash TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    url TEXT NOT NULL,
    body TEXT NOT NULL
  )`,
  drift_events: `CREATE TABLE drift_events (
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
  )`,
  investigations: `CREATE TABLE investigations (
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
    created_at TEXT NOT NULL,
    failure_category TEXT,
    failure_stage TEXT
  )`,
  remediations: `CREATE TABLE remediations (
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
    run_meta TEXT,
    failure_category TEXT,
    failure_stage TEXT
  )`,
  pull_requests: `CREATE TABLE pull_requests (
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
  )`,
  jobs: `CREATE TABLE jobs (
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
  )`,
  user_settings: `CREATE TABLE user_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    agent_cmd TEXT,
    updated_at TEXT NOT NULL
  )`,
  webhook_events: `CREATE TABLE webhook_events (
    id TEXT PRIMARY KEY,
    delivery TEXT UNIQUE,
    event TEXT NOT NULL,
    action TEXT,
    received_at TEXT NOT NULL
  )`,
  remediation_events: `CREATE TABLE remediation_events (
    id TEXT PRIMARY KEY,
    remediation_id TEXT NOT NULL REFERENCES remediations(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL,
    status TEXT,
    command TEXT,
    exit_code INTEGER,
    duration_ms INTEGER,
    file_paths TEXT NOT NULL DEFAULT '[]',
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  ai_credentials: `CREATE TABLE ai_credentials (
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
  )`,
  workspace_ai_settings: `CREATE TABLE workspace_ai_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    managed_model TEXT,
    updated_at TEXT NOT NULL
  )`,
  ai_usage: `CREATE TABLE ai_usage (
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
  )`,
  api_keys: `CREATE TABLE api_keys (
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
  )`,
  audit_events: `CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
};

export const LIVE_LEGACY_OMITTED_TABLES = [
  'ai_credentials',
  'ai_usage',
  'api_keys',
  'audit_events',
  'workspace_ai_settings',
] as const;

export const ALL_SOURCE_TABLES = Object.keys(TABLE_DDL);

export interface SourceFixtureOptions {
  empty?: boolean;
  legacyExtras?: boolean;
  omitTables?: readonly string[];
}

function insertRow(db: DatabaseSync, table: string, row: Record<string, unknown>): void {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!exists) return;
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
  db.prepare(sql).run(...columns.map((column) => row[column] ?? null));
}

export function insertFixtureRow(db: DatabaseSync, table: string, row: Record<string, unknown>): void {
  insertRow(db, table, row);
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return rows.some((row) => typeof row === 'object' && row !== null && Reflect.get(row, 'name') === column);
}

function seedRepresentativeRows(db: DatabaseSync): void {
  insertRow(db, 'users', {
    id: 'usr_1',
    login: 'alice',
    name: '',
    email: null,
    avatar_url: null,
    github_id: '1001',
    oauth_token: 'encrypted-oauth-token-sensitive',
    created_at: '2026-01-02T03:04:05.678+02:00',
  });
  insertRow(db, 'users', {
    id: 'usr_2',
    login: 'bob',
    name: null,
    email: '',
    avatar_url: 'https://avatars.example/bob.png',
    github_id: null,
    oauth_token: null,
    created_at: '2026-01-01T00:00:00Z',
  });

  insertRow(db, 'sessions', {
    id: 'sess_secret_session_key',
    user_id: 'usr_1',
    created_at: '2026-01-03T10:00:00.000Z',
    expires_at: '2026-02-03T10:00:00.000Z',
  });
  insertRow(db, 'sessions', {
    id: 'sess_second_key',
    user_id: 'usr_2',
    created_at: '2026-01-04T10:00:00+05:30',
    expires_at: '2026-02-04T10:00:00+05:30',
  });

  insertRow(db, 'installations', {
    id: 'ins_1',
    user_id: 'usr_1',
    installation_id: 42,
    account_login: 'alice',
    account_type: 'User',
    created_at: '2026-01-02T00:00:00Z',
    revoked_at: null,
  });
  insertRow(db, 'installations', {
    id: 'ins_2',
    user_id: 'usr_2',
    installation_id: 2147483647,
    account_login: 'bob-org',
    account_type: 'Organization',
    created_at: '2026-01-02T00:00:00Z',
    revoked_at: '2026-01-03T00:00:00Z',
  });

  insertRow(db, 'repos', {
    id: 'repo_1',
    user_id: 'usr_1',
    installation_id: 'ins_1',
    source: 'github',
    owner: 'alice',
    name: 'app',
    full_name: 'alice/app',
    workspace: '/workspaces/repo_1',
    default_branch: 'main',
    monitoring: 1,
    created_at: '2026-01-02T01:00:00Z',
    removed_at: null,
    last_synced_at: '2026-01-05T12:00:00.123Z',
    last_sync_status: 'ok',
    last_sync_error: null,
    test_cmd: '',
    agent_cmd: 'codex --full-auto',
    agent_provider: 'openai',
    agent_model: 'gpt-test',
    agent_timeout_ms: 123456,
    max_rounds: 4,
    provider_override: null,
  });
  insertRow(db, 'repos', {
    id: 'repo_2',
    user_id: 'usr_1',
    installation_id: null,
    source: 'local',
    owner: 'alice',
    name: 'local',
    full_name: 'alice/local',
    workspace: '/workspaces/repo_2',
    default_branch: null,
    monitoring: 0,
    created_at: '2026-01-02T02:00:00Z',
    removed_at: '2026-01-06T00:00:00Z',
    last_synced_at: null,
    last_sync_status: null,
    last_sync_error: 'network unavailable',
    test_cmd: null,
    agent_cmd: null,
    agent_provider: null,
    agent_model: null,
    agent_timeout_ms: null,
    max_rounds: null,
    provider_override: null,
  });

  insertRow(db, 'repo_sources', {
    id: 'src_1',
    repo_id: 'repo_1',
    provider: 'stripe',
    kind: 'spec',
    label: 'Stripe OpenAPI',
    url: 'https://example.test/stripe.json',
    origin: 'registry',
    created_at: '2026-01-02T03:00:00Z',
  });
  insertRow(db, 'repo_sources', {
    id: 'src_2',
    repo_id: 'repo_1',
    provider: 'stripe',
    kind: 'changelog',
    label: '',
    url: 'https://example.test/stripe-changelog',
    origin: 'custom',
    created_at: '2026-01-02T04:00:00Z',
  });

  insertRow(db, 'repo_kv', {
    repo_id: 'repo_1',
    key: 'baseline',
    value: '{"version":1,"items":["a","b"]}',
    updated_at: '2026-01-02T05:00:00Z',
  });
  insertRow(db, 'repo_kv', {
    repo_id: 'repo_1',
    key: 'empty-value',
    value: '',
    updated_at: '2026-01-02T06:00:00Z',
  });

  insertRow(db, 'evidence', {
    id: 'ev_1',
    repo_id: 'repo_1',
    source_id: 'src_1',
    provider: 'stripe',
    kind: 'spec',
    hash: 'abc123',
    fetched_at: '2026-01-02T07:00:00Z',
    url: 'https://example.test/stripe.json',
    body: '{"openapi":"3.1.0","paths":{"/v1/charges":{"get":{}}}}',
  });
  insertRow(db, 'evidence', {
    id: 'ev_2',
    repo_id: 'repo_1',
    source_id: 'src_2',
    provider: 'stripe',
    kind: 'changelog',
    hash: 'def456',
    fetched_at: '2026-01-02T08:00:00.999Z',
    url: 'https://example.test/changelog',
    body: '<html><body>line one\nline two &amp; more</body></html>',
  });

  insertRow(db, 'drift_events', {
    id: 'drift_1',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    provider: 'stripe',
    event_key: 'stripe:evt_1',
    source_id: 'src_1',
    source_kind: 'spec',
    summary: 'breaking change: purchase_cost is now an object',
    severity: 'breaking',
    detected_at: '2026-01-02T09:00:00Z',
    payload: '{"type":"breaking","changes":[{"path":"purchase_cost"}]}',
    impacts: '[]',
    created_at: '2026-01-02T09:00:01Z',
  });
  insertRow(db, 'drift_events', {
    id: 'drift_2',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    provider: 'stripe',
    event_key: 'stripe:evt_2',
    source_id: 'src_2',
    source_kind: 'changelog',
    summary: 'info: new field added',
    severity: 'info',
    detected_at: '2026-01-03T09:00:00+02:00',
    payload: '{"note":"unicode ✓","nested":{"a":null,"b":[1,2,3]}}',
    impacts: '[{"file":"src/a.ts","line":10}]',
    created_at: '2026-01-03T07:00:00Z',
  });

  insertRow(db, 'investigations', {
    id: 'inv_1',
    drift_id: 'drift_1',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'succeeded',
    classification: 'affected',
    confidence: 'high',
    summary: '',
    impacted_files: '["src/a.ts","src/b.ts"]',
    decision: 'fix',
    packet_path: '/artifacts/inv_1/packet.md',
    log_path: '/artifacts/inv_1/run.log',
    run_meta: '{"steps":2,"model":"gpt-test"}',
    verified_locations: '[{"file":"src/a.ts","line":10}]',
    error: null,
    started_at: '2026-01-02T10:00:00Z',
    finished_at: '2026-01-02T10:05:00Z',
    created_at: '2026-01-02T09:59:59Z',
    failure_category: null,
    failure_stage: null,
  });
  insertRow(db, 'investigations', {
    id: 'inv_2',
    drift_id: 'drift_2',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'queued',
    classification: null,
    confidence: null,
    summary: null,
    impacted_files: '[]',
    decision: null,
    packet_path: null,
    log_path: null,
    run_meta: null,
    verified_locations: '[]',
    error: null,
    started_at: null,
    finished_at: null,
    created_at: '2026-01-03T08:00:00Z',
    failure_category: null,
    failure_stage: null,
  });

  insertRow(db, 'remediations', {
    id: 'rem_1',
    drift_id: 'drift_1',
    investigation_id: 'inv_1',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'proven',
    report: 'fixed purchase_cost usage',
    diff: 'diff --git a/src/a.ts b/src/a.ts\n+const x = 1;\n',
    changed_files: '["src/a.ts"]',
    error: null,
    started_at: '2026-01-02T11:00:00Z',
    finished_at: '2026-01-02T11:30:00Z',
    created_at: '2026-01-02T10:59:59Z',
    agent_cmd: '',
    run_meta: '{"rounds":1}',
    failure_category: null,
    failure_stage: null,
  });
  insertRow(db, 'remediations', {
    id: 'rem_2',
    drift_id: 'drift_2',
    investigation_id: 'inv_2',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'failed',
    report: null,
    diff: null,
    changed_files: '[]',
    error: 'agent failed',
    started_at: null,
    finished_at: null,
    created_at: '2026-01-03T08:30:00Z',
    agent_cmd: null,
    run_meta: null,
    failure_category: 'agent_error',
    failure_stage: 'fix',
  });

  insertRow(db, 'pull_requests', {
    id: 'pr_1',
    remediation_id: 'rem_1',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'created',
    url: 'https://github.com/alice/app/pull/7',
    number: 7,
    branch: 'inifore/fix-1',
    title: 'Fix Stripe purchase_cost handling',
    state: 'open',
    error: null,
    created_at: '2026-01-02T12:00:00Z',
    updated_at: '2026-01-02T12:05:00Z',
  });
  insertRow(db, 'pull_requests', {
    id: 'pr_2',
    remediation_id: 'rem_2',
    repo_id: 'repo_1',
    user_id: 'usr_1',
    status: 'failed',
    url: null,
    number: null,
    branch: null,
    title: null,
    state: null,
    error: 'no changes',
    created_at: '2026-01-03T09:00:00Z',
    updated_at: '2026-01-03T09:01:00Z',
  });

  insertRow(db, 'jobs', {
    id: 'job_1',
    user_id: 'usr_1',
    type: 'sync_repo',
    status: 'succeeded',
    progress: 100,
    message: '',
    payload: '{"repoId":"repo_1"}',
    result: '{"ok":true}',
    error: null,
    attempt: 1,
    max_attempts: 2,
    dedupe_key: null,
    created_at: '2026-01-02T01:00:00Z',
    updated_at: '2026-01-02T01:01:00Z',
    started_at: '2026-01-02T01:00:10Z',
    finished_at: '2026-01-02T01:01:00Z',
    heartbeat_at: null,
  });
  insertRow(db, 'jobs', {
    id: 'job_2',
    user_id: 'usr_1',
    type: 'investigate',
    status: 'queued',
    progress: 0,
    message: 'waiting',
    payload: '{"driftId":"drift_2"}',
    result: null,
    error: null,
    attempt: 0,
    max_attempts: 3,
    dedupe_key: 'investigate:drift_2',
    created_at: '2026-01-03T08:00:00Z',
    updated_at: '2026-01-03T08:00:00Z',
    started_at: null,
    finished_at: null,
    heartbeat_at: null,
  });
  insertRow(db, 'jobs', {
    id: 'job_3',
    user_id: 'usr_1',
    type: 'remediate',
    status: 'failed',
    progress: 50,
    message: 'agent failed',
    payload: '{"driftId":"drift_2"}',
    result: null,
    error: 'boom',
    attempt: 2,
    max_attempts: 2,
    dedupe_key: 'remediate:drift_2',
    created_at: '2026-01-03T08:10:00Z',
    updated_at: '2026-01-03T08:20:00Z',
    started_at: '2026-01-03T08:11:00Z',
    finished_at: '2026-01-03T08:20:00Z',
    heartbeat_at: '2026-01-03T08:19:00Z',
  });

  insertRow(db, 'user_settings', {
    user_id: 'usr_1',
    agent_cmd: '',
    updated_at: '2026-01-02T00:00:00Z',
  });

  insertRow(db, 'webhook_events', {
    id: 'wh_1',
    delivery: 'delivery-1',
    event: 'installation.created',
    action: null,
    received_at: '2026-01-02T00:00:00Z',
  });
  insertRow(db, 'webhook_events', {
    id: 'wh_2',
    delivery: 'delivery-2',
    event: 'pull_request',
    action: 'synchronize',
    received_at: '2026-01-02T00:00:01Z',
  });

  insertRow(db, 'remediation_events', {
    id: 'remevt_1',
    remediation_id: 'rem_1',
    run_id: 'run_1',
    seq: 1,
    event_type: 'started',
    actor: 'runner',
    status: null,
    command: 'npm test',
    exit_code: null,
    duration_ms: null,
    file_paths: '[]',
    metadata: '{}',
    created_at: '2026-01-02T11:00:00Z',
  });
  insertRow(db, 'remediation_events', {
    id: 'remevt_2',
    remediation_id: 'rem_1',
    run_id: 'run_1',
    seq: 2,
    event_type: 'completed',
    actor: 'runner',
    status: 'succeeded',
    command: 'npm test',
    exit_code: 0,
    duration_ms: 123,
    file_paths: '["src/a.ts"]',
    metadata: '{"ok":true}',
    created_at: '2026-01-02T11:30:00Z',
  });

  insertRow(db, 'ai_credentials', {
    id: 'cred_1',
    user_id: 'usr_1',
    repo_id: null,
    provider: 'openai',
    model: 'gpt-test',
    base_url: null,
    api_key: 'v1:encrypted:ciphertext-do-not-print',
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    last_tested_at: null,
    last_test_status: null,
  });
  insertRow(db, 'ai_credentials', {
    id: 'cred_2',
    user_id: 'usr_1',
    repo_id: 'repo_1',
    provider: 'anthropic',
    model: 'claude-test',
    base_url: 'https://api.example.test/v1',
    api_key: 'v1:encrypted:another-ciphertext',
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    last_tested_at: '2026-01-02T00:01:00Z',
    last_test_status: 'ok',
  });

  insertRow(db, 'workspace_ai_settings', {
    user_id: 'usr_1',
    mode: 'managed',
    managed_model: null,
    updated_at: '2026-01-02T00:00:00Z',
  });

  insertRow(db, 'ai_usage', {
    id: 'usage_1',
    user_id: 'usr_1',
    repo_id: 'repo_1',
    drift_id: 'drift_1',
    stage: 'investigate',
    mode: 'byok',
    provider: 'openai',
    model: 'gpt-test',
    input_tokens: 100,
    output_tokens: 50,
    total_tokens: 150,
    estimated_cost_usd: 12.5,
    status: 'ok',
    error_code: null,
    created_at: '2026-01-02T10:00:00Z',
  });
  insertRow(db, 'ai_usage', {
    id: 'usage_2',
    user_id: 'usr_2',
    repo_id: null,
    drift_id: null,
    stage: 'remediate',
    mode: 'managed',
    provider: 'anthropic',
    model: 'claude-test',
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
    status: 'error',
    error_code: 'upstream_error',
    created_at: '2026-01-02T11:00:00Z',
  });

  insertRow(db, 'api_keys', {
    id: 'key_1',
    user_id: 'usr_1',
    name: 'ci',
    prefix: 'inifore_abc',
    key_hash: 'sha256-hash-value-sensitive',
    scopes: '["read","write"]',
    created_at: '2026-01-02T00:00:00Z',
    last_used_at: '2026-01-03T00:00:00Z',
    expires_at: null,
    revoked_at: null,
  });

  insertRow(db, 'audit_events', {
    id: 'audit_1',
    user_id: 'usr_1',
    actor: 'user',
    action: 'repo.created',
    target_type: 'repo',
    target_id: 'repo_1',
    metadata: '{"source":"github"}',
    created_at: '2026-01-02T00:00:00Z',
  });
}

export function createSourceFixture(path: string, options: SourceFixtureOptions = {}): void {
  mkdirSync(dirname(path), { recursive: true });
  const omitted = new Set(options.omitTables ?? []);
  const db = new DatabaseSync(path);
  try {
    for (const [name, ddl] of Object.entries(TABLE_DDL)) {
      if (omitted.has(name)) continue;
      db.exec(ddl);
    }
    if (options.legacyExtras) {
      if (!omitted.has('jobs')) db.exec('ALTER TABLE jobs ADD COLUMN actor TEXT');
      if (!omitted.has('remediations')) db.exec('ALTER TABLE remediations ADD COLUMN log_path TEXT');
    }
    if (options.empty !== true) {
      seedRepresentativeRows(db);
      if (options.legacyExtras) {
        if (hasColumn(db, 'jobs', 'actor')) db.exec("UPDATE jobs SET actor = 'inifore'");
        if (hasColumn(db, 'remediations', 'log_path')) db.exec('UPDATE remediations SET log_path = NULL');
      }
    }
  } finally {
    db.close();
  }
}
