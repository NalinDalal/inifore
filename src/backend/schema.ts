import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  login: text('login').notNull().unique(),
  name: text('name'),
  email: text('email'),
  avatarUrl: text('avatar_url'),
  githubId: text('github_id'),
  oauthToken: text('oauth_token'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex('users_github_id_unique').on(t.githubId)]);

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('sessions_user').on(t.userId)]);

export const installations = pgTable('installations', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  installationId: integer('installation_id').notNull(),
  accountLogin: text('account_login').notNull(),
  accountType: text('account_type').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (t) => [uniqueIndex('installations_user_installation_unique').on(t.userId, t.installationId)]);

export const repos = pgTable('repos', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  installationId: text('installation_id').references(() => installations.id, { onDelete: 'set null' }),
  source: varchar('source', { length: 16 }).notNull(),
  owner: text('owner').notNull(),
  name: text('name').notNull(),
  fullName: text('full_name').notNull(),
  workspace: text('workspace').notNull(),
  defaultBranch: text('default_branch'),
  monitoring: boolean('monitoring').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastSyncStatus: text('last_sync_status'),
  lastSyncError: text('last_sync_error'),
  testCmd: text('test_cmd'),
  agentCmd: text('agent_cmd'),
  agentProvider: text('agent_provider'),
  agentModel: text('agent_model'),
  agentTimeoutMs: integer('agent_timeout_ms'),
  maxRounds: integer('max_rounds'),
  providerOverride: text('provider_override'),
}, (t) => [uniqueIndex('repos_user_fullname_unique').on(t.userId, t.fullName), index('repos_user').on(t.userId)]);

export const repoSources = pgTable('repo_sources', {
  id: text('id').primaryKey(),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  url: text('url').notNull(),
  origin: text('origin').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex('repo_sources_repo_url_unique').on(t.repoId, t.url), index('repo_sources_repo').on(t.repoId)]);

export const repoKv = pgTable('repo_kv', {
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.repoId, t.key] })]);

export const evidence = pgTable('evidence', {
  id: text('id').primaryKey(),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').notNull(),
  provider: text('provider').notNull(),
  kind: text('kind').notNull(),
  hash: text('hash').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  url: text('url').notNull(),
  body: text('body').notNull(),
}, (t) => [index('evidence_repo').on(t.repoId, t.sourceId)]);

export const driftEvents = pgTable('drift_events', {
  id: text('id').primaryKey(),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  eventKey: text('event_key').notNull(),
  sourceId: text('source_id').notNull(),
  sourceKind: text('source_kind').notNull(),
  summary: text('summary').notNull(),
  severity: text('severity').notNull(),
  detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
  payload: jsonb('payload').notNull(),
  impacts: jsonb('impacts').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex('drift_events_repo_key_unique').on(t.repoId, t.eventKey),
  index('drift_user').on(t.userId, t.detectedAt),
]);

export const investigations = pgTable('investigations', {
  id: text('id').primaryKey(),
  driftId: text('drift_id').notNull().unique().references(() => driftEvents.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  classification: text('classification'),
  confidence: text('confidence'),
  summary: text('summary'),
  impactedFiles: jsonb('impacted_files').notNull().default(sql`'[]'::jsonb`),
  decision: text('decision'),
  packetPath: text('packet_path'),
  logPath: text('log_path'),
  runMeta: jsonb('run_meta'),
  verifiedLocations: jsonb('verified_locations').notNull().default(sql`'[]'::jsonb`),
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  failureCategory: text('failure_category'),
  failureStage: text('failure_stage'),
}, (t) => [index('investigations_user').on(t.userId)]);

export const remediations = pgTable('remediations', {
  id: text('id').primaryKey(),
  driftId: text('drift_id').notNull().unique().references(() => driftEvents.id, { onDelete: 'cascade' }),
  investigationId: text('investigation_id').notNull().references(() => investigations.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  report: text('report'),
  diff: text('diff'),
  changedFiles: jsonb('changed_files').notNull().default(sql`'[]'::jsonb`),
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  agentCmd: text('agent_cmd'),
  runMeta: jsonb('run_meta'),
  failureCategory: text('failure_category'),
  failureStage: text('failure_stage'),
});

export const pullRequests = pgTable('pull_requests', {
  id: text('id').primaryKey(),
  remediationId: text('remediation_id').notNull().unique().references(() => remediations.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  url: text('url'),
  number: integer('number'),
  branch: text('branch'),
  title: text('title'),
  state: text('state'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const jobs = pgTable('jobs', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  status: text('status').notNull(),
  progress: integer('progress').notNull().default(0),
  message: text('message').notNull().default(''),
  payload: jsonb('payload').notNull(),
  result: jsonb('result'),
  error: text('error'),
  attempt: integer('attempt').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(2),
  dedupeKey: text('dedupe_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
}, (t) => [
  index('jobs_status').on(t.status, t.createdAt),
  index('jobs_dedupe').on(t.dedupeKey, t.status),
  uniqueIndex('jobs_active_dedupe_unique')
    .on(t.userId, t.dedupeKey)
    .where(sql`dedupe_key IS NOT NULL AND status IN ('queued', 'running')`),
]);

export const userSettings = pgTable('user_settings', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  agentCmd: text('agent_cmd'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const webhookEvents = pgTable('webhook_events', {
  id: text('id').primaryKey(),
  delivery: text('delivery').notNull().unique(),
  event: text('event').notNull(),
  action: text('action'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
});

export const remediationEvents = pgTable('remediation_events', {
  id: text('id').primaryKey(),
  remediationId: text('remediation_id').notNull().references(() => remediations.id, { onDelete: 'cascade' }),
  runId: text('run_id').notNull(),
  seq: integer('seq').notNull(),
  eventType: text('event_type').notNull(),
  actor: text('actor').notNull(),
  status: text('status'),
  command: text('command'),
  exitCode: integer('exit_code'),
  durationMs: integer('duration_ms'),
  filePaths: jsonb('file_paths').notNull().default(sql`'[]'::jsonb`),
  metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [index('remediation_events_remediation').on(t.remediationId, t.seq, t.createdAt)]);

export const aiCredentials = pgTable('ai_credentials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').references(() => repos.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  baseUrl: text('base_url'),
  apiKey: text('api_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestStatus: text('last_test_status'),
}, (t) => [
  index('ai_credentials_user').on(t.userId, t.repoId),
  uniqueIndex('ai_credentials_workspace_unique')
    .on(t.userId)
    .where(sql`repo_id IS NULL`),
  uniqueIndex('ai_credentials_repo_unique')
    .on(t.userId, t.repoId)
    .where(sql`repo_id IS NOT NULL`),
]);

export const workspaceAiSettings = pgTable('workspace_ai_settings', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull(),
  managedModel: text('managed_model'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const aiUsage = pgTable('ai_usage', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').references(() => repos.id, { onDelete: 'set null' }),
  driftId: text('drift_id'),
  stage: text('stage').notNull(),
  mode: text('mode').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  totalTokens: integer('total_tokens').notNull().default(0),
  estimatedCostUsd: numeric('estimated_cost_usd', { precision: 14, scale: 6 }).notNull().default('0'),
  status: text('status').notNull(),
  errorCode: text('error_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [index('ai_usage_user_day').on(t.userId, t.createdAt)]);

export const apiKeys = pgTable('api_keys', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  scopes: jsonb('scopes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at'),
  expiresAt: timestamp('expires_at'),
  revokedAt: timestamp('revoked_at'),
}, (t) => [index('api_keys_user').on(t.userId, t.createdAt)]);

export const auditEvents = pgTable('audit_events', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [index('audit_events_user').on(t.userId, t.createdAt)]);

/**
 * Short-lived runner credentials for GitHub Actions execution. Each credential
 * is bound to exactly one user, repository, job, and execution attempt, with
 * an expiry and single-use consumption for replay protection.
 */
export const runnerCredentials = pgTable('runner_credentials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  repoId: text('repo_id').notNull().references(() => repos.id, { onDelete: 'cascade' }),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  attempt: integer('attempt').notNull(),
  nonce: text('nonce').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('runner_credentials_job').on(t.jobId),
  index('runner_credentials_user_repo').on(t.userId, t.repoId),
  index('runner_credentials_expires').on(t.expiresAt),
]);
