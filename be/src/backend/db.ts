import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Database } from './pg.ts';

export type { Database } from './pg.ts';
export { openDatabase } from './pg.ts';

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
  monitoring: boolean;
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
  agent_cmd: string | null;
  run_meta: string | null;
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

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url').toLowerCase()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export async function getRepoForUser(db: Database, userId: string, repoId: string): Promise<RepoRow | null> {
  const row = await db.get('SELECT * FROM repos WHERE id = $1 AND user_id = $2 AND removed_at IS NULL', [repoId, userId]);
  return row ? toRepo(row) : null;
}

export async function getDriftForUser(db: Database, userId: string, driftId: string): Promise<DriftRow | null> {
  const row = await db.get('SELECT * FROM drift_events WHERE id = $1 AND user_id = $2', [driftId, userId]);
  return row ? toDrift(row) : null;
}

export async function listRepos(db: Database, userId: string): Promise<RepoRow[]> {
  const rows = await db.all('SELECT * FROM repos WHERE user_id = $1 AND removed_at IS NULL ORDER BY created_at DESC', [userId]);
  return rows.map(toRepo);
}

export async function listRepoSources(db: Database, repoId: string): Promise<RepoSourceRow[]> {
  const rows = await db.all('SELECT * FROM repo_sources WHERE repo_id = $1 ORDER BY provider, kind, label', [repoId]);
  return rows.map(toSource);
}

export async function listRepoSourcesForSync(db: Database, repoId: string): Promise<RepoSourceRow[]> {
  const rows = await db.all('SELECT * FROM repo_sources WHERE repo_id = $1 ORDER BY provider, kind', [repoId]);
  return rows.map(toSource);
}

export interface RepoSourceWrite {
  id: string;
  provider: string;
  kind: RepoSourceRow['kind'];
  label: string;
  url: string;
  origin: RepoSourceRow['origin'];
  created_at?: string;
}

export async function insertRepoSource(db: Database, repoId: string, source: RepoSourceWrite): Promise<boolean> {
  const result = await db.run(
    `INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      source.id,
      repoId,
      source.provider,
      source.kind,
      source.label,
      source.url,
      source.origin,
      source.created_at ?? nowIso(),
    ],
  );
  return result.changes > 0;
}

export async function upsertRepoSource(
  db: Database,
  repoId: string,
  source: Pick<RepoSourceWrite, 'id' | 'provider' | 'kind' | 'label' | 'url'>,
): Promise<void> {
  await db.run(
    `INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'custom', $7)
     ON CONFLICT (repo_id, url) DO UPDATE SET provider = EXCLUDED.provider, kind = EXCLUDED.kind, label = EXCLUDED.label`,
    [source.id, repoId, source.provider, source.kind, source.label, source.url, nowIso()],
  );
}

export async function deleteRepoSource(db: Database, repoId: string, sourceId: string): Promise<boolean> {
  const result = await db.run('DELETE FROM repo_sources WHERE id = $1 AND repo_id = $2', [sourceId, repoId]);
  return result.changes > 0;
}

export async function setRepoMonitoring(db: Database, userId: string, repoId: string, monitoring: boolean): Promise<void> {
  await db.run('UPDATE repos SET monitoring = $1 WHERE id = $2 AND user_id = $3', [monitoring, repoId, userId]);
}

export async function removeRepoForUser(db: Database, userId: string, repoId: string): Promise<void> {
  await db.run('UPDATE repos SET removed_at = $1 WHERE id = $2 AND user_id = $3', [nowIso(), repoId, userId]);
}

export interface RepoSettingsUpdate {
  test_cmd: string | null;
  agent_cmd: string | null;
  agent_provider: string | null;
  agent_model: string | null;
  agent_timeout_ms: number | null;
  max_rounds: number | null;
  provider_override: string | null;
}

export async function updateRepoSettings(
  db: Database,
  userId: string,
  repoId: string,
  settings: RepoSettingsUpdate,
): Promise<void> {
  await db.run(
    `UPDATE repos SET test_cmd = $1, agent_cmd = $2, agent_provider = $3, agent_model = $4,
       agent_timeout_ms = $5, max_rounds = $6, provider_override = $7
     WHERE id = $8 AND user_id = $9`,
    [
      settings.test_cmd,
      settings.agent_cmd,
      settings.agent_provider,
      settings.agent_model,
      settings.agent_timeout_ms,
      settings.max_rounds,
      settings.provider_override,
      repoId,
      userId,
    ],
  );
}

export async function recordRepoSyncResult(
  db: Database,
  repoId: string,
  syncedAt: string,
  status: string,
  error: string | null,
): Promise<void> {
  await db.run(
    'UPDATE repos SET last_synced_at = $1, last_sync_status = $2, last_sync_error = $3 WHERE id = $4',
    [syncedAt, status, error, repoId],
  );
}

export async function getInvestigationForDrift(db: Database, driftId: string): Promise<InvestigationRow | null> {
  const row = await db.get('SELECT * FROM investigations WHERE drift_id = $1', [driftId]);
  return row ? toInvestigation(row) : null;
}

export async function getInvestigationForDriftForUser(
  db: Database,
  driftId: string,
  userId: string,
): Promise<InvestigationRow | null> {
  const row = await db.get('SELECT * FROM investigations WHERE drift_id = $1 AND user_id = $2', [driftId, userId]);
  return row ? toInvestigation(row) : null;
}

export interface BeginInvestigationInput {
  driftId: string;
  repoId: string;
  userId: string;
  startedAt?: string;
}

export interface InvestigationCompletionInput {
  status: InvestigationRow['status'];
  classification: InvestigationRow['classification'];
  confidence: InvestigationRow['confidence'];
  summary: string | null;
  impactedFiles: string;
  decision: string | null;
  packetPath: string | null;
  logPath: string | null;
  runMeta: string | null;
  verifiedLocations: string;
  error: string | null;
  finishedAt: string;
}

export async function beginInvestigation(
  db: Database,
  input: BeginInvestigationInput,
): Promise<{ id: string; createdAt: string }> {
  const existing = await db.get('SELECT * FROM investigations WHERE drift_id = $1', [input.driftId]);
  const id = existing ? String(existing.id) : newId('inv');
  const now = input.startedAt ?? nowIso();
  const createdAt = existing ? String(existing.created_at) : now;
  if (existing) {
    await db.run(
      `UPDATE investigations SET status = 'running', error = NULL, started_at = $1, finished_at = NULL,
        decision = NULL, classification = NULL, confidence = NULL, summary = NULL,
        impacted_files = '[]'::jsonb, verified_locations = '[]'::jsonb
       WHERE id = $2`,
      [now, id],
    );
  } else {
    await db.run(
      `INSERT INTO investigations (id, drift_id, repo_id, user_id, status, impacted_files, verified_locations, created_at, started_at)
       VALUES ($1, $2, $3, $4, 'running', '[]'::jsonb, '[]'::jsonb, $5, $6)`,
      [id, input.driftId, input.repoId, input.userId, createdAt, now],
    );
  }
  return { id, createdAt };
}

export async function finishInvestigation(
  db: Database,
  investigationId: string,
  input: InvestigationCompletionInput,
): Promise<void> {
  await db.run(
    `UPDATE investigations SET status = $1, classification = $2, confidence = $3, summary = $4,
      impacted_files = $5, decision = $6, packet_path = $7, log_path = $8, run_meta = $9,
      verified_locations = $10, error = $11, finished_at = $12
     WHERE id = $13`,
    [
      input.status,
      input.classification,
      input.confidence,
      input.summary,
      input.impactedFiles,
      input.decision,
      input.packetPath,
      input.logPath,
      input.runMeta,
      input.verifiedLocations,
      input.error,
      input.finishedAt,
      investigationId,
    ],
  );
}

export async function markInvestigationFailed(
  db: Database,
  driftId: string,
  message: string,
  finishedAt = nowIso(),
): Promise<void> {
  await db.run(
    `UPDATE investigations SET status = 'failed', error = $1, finished_at = $2
     WHERE drift_id = $3 AND status = 'running'`,
    [message, finishedAt, driftId],
  );
}

export interface BeginRemediationInput {
  driftId: string;
  investigationId: string;
  repoId: string;
  userId: string;
  startedAt?: string;
  agentCmd?: string | null;
  runMeta?: string | null;
}

export async function beginRemediation(
  db: Database,
  input: BeginRemediationInput,
): Promise<{ id: string; created: boolean }> {
  const existing = await db.get('SELECT id FROM remediations WHERE drift_id = $1', [input.driftId]);
  const id = existing ? String(existing.id) : newId('rem');
  const now = input.startedAt ?? nowIso();
  const includeRunContext = input.agentCmd !== undefined || input.runMeta !== undefined;
  if (existing) {
    if (includeRunContext) {
      await db.run(
        `UPDATE remediations SET status = 'running', error = NULL, started_at = $1, finished_at = NULL,
          report = NULL, diff = NULL, changed_files = '[]'::jsonb, agent_cmd = $2, run_meta = $3
         WHERE id = $4`,
        [now, input.agentCmd ?? null, input.runMeta ?? null, id],
      );
    } else {
      await db.run(
        `UPDATE remediations SET status = 'running', error = NULL, started_at = $1, finished_at = NULL,
          report = NULL, diff = NULL, changed_files = '[]'::jsonb
         WHERE id = $2`,
        [now, id],
      );
    }
  } else if (includeRunContext) {
    await db.run(
      `INSERT INTO remediations (id, drift_id, investigation_id, repo_id, user_id, status, changed_files, created_at, started_at, agent_cmd, run_meta)
       VALUES ($1, $2, $3, $4, $5, 'running', '[]'::jsonb, $6, $7, $8, $9)`,
      [
        id,
        input.driftId,
        input.investigationId,
        input.repoId,
        input.userId,
        now,
        now,
        input.agentCmd ?? null,
        input.runMeta ?? null,
      ],
    );
  } else {
    await db.run(
      `INSERT INTO remediations (id, drift_id, investigation_id, repo_id, user_id, status, changed_files, created_at, started_at)
       VALUES ($1, $2, $3, $4, $5, 'running', '[]'::jsonb, $6, $7)`,
      [id, input.driftId, input.investigationId, input.repoId, input.userId, now, now],
    );
  }
  return { id, created: !existing };
}

export async function setRemediationRunContext(
  db: Database,
  remediationId: string,
  agentCmd: string | null,
  runMeta: string,
): Promise<void> {
  await db.run('UPDATE remediations SET agent_cmd = $1, run_meta = $2 WHERE id = $3', [agentCmd, runMeta, remediationId]);
}

export async function failRemediation(
  db: Database,
  remediationId: string,
  error: string,
  runMeta: string,
  finishedAt: string,
): Promise<void> {
  await db.run(
    'UPDATE remediations SET status = $1, error = $2, run_meta = $3, finished_at = $4 WHERE id = $5',
    ['failed', error, runMeta, finishedAt, remediationId],
  );
}

export async function completeRemediation(
  db: Database,
  remediationId: string,
  input: {
    status: RemediationRow['status'];
    report: string;
    diff: string;
    changedFiles: string;
    runMeta: string;
    finishedAt: string;
  },
): Promise<void> {
  await db.run(
    `UPDATE remediations SET status = $1, report = $2, diff = $3, changed_files = $4, run_meta = $5, finished_at = $6
     WHERE id = $7`,
    [input.status, input.report, input.diff, input.changedFiles, input.runMeta, input.finishedAt, remediationId],
  );
}

export async function updateRemediationFromRunner(
  db: Database,
  remediationId: string,
  input: {
    status: RemediationRow['status'];
    report: string | null;
    diff: string | null;
    changedFiles: string;
    error: string | null;
    runMeta: string;
    finishedAt: string;
  },
): Promise<void> {
  await db.run(
    `UPDATE remediations SET status = $1, report = $2, diff = $3, changed_files = $4, error = $5,
      run_meta = $6, finished_at = $7
     WHERE id = $8`,
    [
      input.status,
      input.report,
      input.diff,
      input.changedFiles,
      input.error,
      input.runMeta,
      input.finishedAt,
      remediationId,
    ],
  );
}

export async function markRemediationVerifying(
  db: Database,
  remediationId: string,
  runMeta: string,
): Promise<void> {
  await db.run("UPDATE remediations SET status = 'verifying', run_meta = $1 WHERE id = $2", [runMeta, remediationId]);
}

export async function markRemediationNotProven(
  db: Database,
  remediationId: string,
  error: string,
): Promise<void> {
  await db.run("UPDATE remediations SET status = 'not_proven', error = $1 WHERE id = $2", [error, remediationId]);
}

export async function markRemediationFailed(
  db: Database,
  driftId: string,
  message: string,
  finishedAt = nowIso(),
): Promise<void> {
  await db.run(
    `UPDATE remediations SET status = 'failed', error = $1, finished_at = $2
     WHERE drift_id = $3 AND status IN ('running', 'verifying')`,
    [message, finishedAt, driftId],
  );
}

export async function getRemediationForDrift(db: Database, driftId: string): Promise<RemediationRow | null> {
  const row = await db.get('SELECT * FROM remediations WHERE drift_id = $1', [driftId]);
  return row ? toRemediation(row) : null;
}

export async function getRemediationByIdForUser(
  db: Database,
  remediationId: string,
  userId: string,
): Promise<RemediationRow | null> {
  const row = await db.get('SELECT * FROM remediations WHERE id = $1 AND user_id = $2', [remediationId, userId]);
  return row ? toRemediation(row) : null;
}

export async function getRemediationIdForDriftForUser(
  db: Database,
  driftId: string,
  userId: string,
): Promise<string | null> {
  const row = await db.get('SELECT id FROM remediations WHERE drift_id = $1 AND user_id = $2', [driftId, userId]);
  return row ? String(row.id) : null;
}

export async function getJob(db: Database, jobId: string): Promise<JobRow | null> {
  const row = await db.get('SELECT * FROM jobs WHERE id = $1', [jobId]);
  return row ? toJob(row) : null;
}

export async function updateJobPayloadAndMessage(
  db: Database,
  jobId: string,
  payload: string,
  message: string,
): Promise<void> {
  await db.run('UPDATE jobs SET payload = $1, message = $2 WHERE id = $3', [payload, message, jobId]);
}

export async function getPullRequestForDrift(db: Database, driftId: string): Promise<PullRequestRow | null> {
  const row = await db.get(
    `SELECT pr.* FROM pull_requests pr
     JOIN remediations rem ON rem.id = pr.remediation_id
     WHERE rem.drift_id = $1`,
    [driftId],
  );
  return row ? toPullRequest(row) : null;
}

export async function getPullRequestByRemediation(
  db: Database,
  remediationId: string,
): Promise<PullRequestRow | null> {
  const row = await db.get('SELECT * FROM pull_requests WHERE remediation_id = $1', [remediationId]);
  return row ? toPullRequest(row) : null;
}

export async function getPullRequestByIdForUser(
  db: Database,
  pullRequestId: string,
  userId: string,
): Promise<PullRequestRow | null> {
  const row = await db.get('SELECT * FROM pull_requests WHERE id = $1 AND user_id = $2', [pullRequestId, userId]);
  return row ? toPullRequest(row) : null;
}

export async function beginPullRequestCreation(
  db: Database,
  input: {
    remediationId: string;
    repoId: string;
    userId: string;
    branch: string;
    title: string;
    now?: string;
  },
): Promise<string> {
  const existing = await db.get('SELECT id FROM pull_requests WHERE remediation_id = $1', [input.remediationId]);
  const id = existing ? String(existing.id) : newId('pr');
  const now = input.now ?? nowIso();
  if (existing) {
    await db.run(
      "UPDATE pull_requests SET status = 'creating', branch = $1, title = $2, error = NULL, updated_at = $3 WHERE id = $4",
      [input.branch, input.title, now, id],
    );
  } else {
    await db.run(
      `INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, branch, title, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'creating', $5, $6, $7, $8)`,
      [id, input.remediationId, input.repoId, input.userId, input.branch, input.title, now, now],
    );
  }
  return id;
}

export async function markPullRequestCreated(
  db: Database,
  pullRequestId: string,
  input: { url: string; number: number; updatedAt: string },
): Promise<void> {
  await db.run(
    "UPDATE pull_requests SET status = 'created', url = $1, number = $2, state = 'open', updated_at = $3 WHERE id = $4",
    [input.url, input.number, input.updatedAt, pullRequestId],
  );
}

export async function markPullRequestFailed(
  db: Database,
  pullRequestId: string,
  error: string,
  updatedAt: string,
): Promise<void> {
  await db.run(
    "UPDATE pull_requests SET status = 'failed', error = $1, updated_at = $2 WHERE id = $3",
    [error, updatedAt, pullRequestId],
  );
}

export async function updatePullRequestStateFromGitHub(
  db: Database,
  pullRequestId: string,
  state: string,
  url: string,
  updatedAt: string,
): Promise<void> {
  await db.run(
    'UPDATE pull_requests SET state = $1, url = $2, updated_at = $3 WHERE id = $4',
    [state, url, updatedAt, pullRequestId],
  );
}

export async function recordRunnerPullRequest(
  db: Database,
  input: {
    remediationId: string;
    repoId: string;
    userId: string;
    url: string;
    number: number | null;
    branch: string | null;
  },
): Promise<void> {
  const existing = await db.get('SELECT id FROM pull_requests WHERE remediation_id = $1', [input.remediationId]);
  if (existing) return;
  const prId = newId('pr');
  const now = nowIso();
  await db.run(
    `INSERT INTO pull_requests (id, remediation_id, repo_id, user_id, status, url, number, branch, title, state, error, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'created', $5, $6, $7, $8, 'open', NULL, $9, $10)
     ON CONFLICT (remediation_id) DO NOTHING`,
    [
      prId,
      input.remediationId,
      input.repoId,
      input.userId,
      input.url,
      input.number,
      input.branch,
      'DriftLock remediation',
      now,
      now,
    ],
  );
}

export async function listRemediationPullRequestsForUser(
  db: Database,
  userId: string,
): Promise<Array<{ pr: PullRequestRow; repoId: string; driftId: string; summary: string }>> {
  const rows = await db.all(
    `SELECT pr.*, d.id AS drift_id, d.summary AS drift_summary
     FROM pull_requests pr
     JOIN remediations rem ON rem.id = pr.remediation_id
     JOIN drift_events d ON d.id = rem.drift_id
     JOIN repos r ON r.id = pr.repo_id
     WHERE pr.user_id = $1 AND r.removed_at IS NULL
     ORDER BY pr.created_at DESC`,
    [userId],
  );
  return rows.map((row) => ({
    pr: toPullRequest({ ...row }),
    repoId: String(row.repo_id),
    driftId: String(row.drift_id),
    summary: String(row.drift_summary ?? ''),
  }));
}

export async function uninvestigatedDriftIds(
  db: Database,
  repoId: string,
  userId: string,
): Promise<string[]> {
  const rows = await db.all(
    `SELECT d.id FROM drift_events d
     LEFT JOIN investigations i ON i.drift_id = d.id
     WHERE d.repo_id = $1 AND d.user_id = $2 AND i.id IS NULL
     ORDER BY d.detected_at DESC LIMIT 20`,
    [repoId, userId],
  );
  return rows.map((row) => String(row.id));
}

export async function markRepoSyncFailed(db: Database, repoId: string, message: string): Promise<void> {
  await db.run(
    "UPDATE repos SET last_sync_status = 'error', last_sync_error = $1 WHERE id = $2",
    [message, repoId],
  );
}

export async function getRepoRecordById(db: Database, repoId: string): Promise<RepoRow | null> {
  const row = await db.get('SELECT * FROM repos WHERE id = $1', [repoId]);
  return row ? toRepo(row) : null;
}

export async function reconcileStaleRuns(
  db: Database,
): Promise<{ investigations: number; remediations: number; pullRequests: number }> {
  return db.transaction(async (tx) => {
    const investigations = await tx.run(
      `UPDATE investigations SET status = 'failed', error = 'interrupted; re-run the investigation', finished_at = $1
       WHERE status = 'running' AND NOT EXISTS (
         SELECT 1 FROM jobs j WHERE j.type = 'investigate' AND j.status IN ('queued','running')
           AND j.payload->>'driftId' = investigations.drift_id
       )`,
      [nowIso()],
    );

    const remediations = await tx.run(
      `UPDATE remediations SET status = 'failed', error = 'interrupted; re-run the remediation', finished_at = $1
       WHERE status = 'running' AND NOT EXISTS (
         SELECT 1 FROM jobs j WHERE j.type IN ('remediate', 'dispatch_runner') AND j.status IN ('queued','running')
           AND j.payload->>'driftId' = remediations.drift_id
       )`,
      [nowIso()],
    );

    const pullRequests = await tx.run(
      `UPDATE pull_requests SET status = 'failed', error = 'interrupted; retry the pull request', updated_at = $1
       WHERE status = 'creating' AND NOT EXISTS (
         SELECT 1 FROM jobs j WHERE j.type = 'create_pr' AND j.status IN ('queued','running')
           AND j.payload->>'driftId' = (SELECT drift_id FROM remediations r WHERE r.id = pull_requests.remediation_id)
       )`,
      [nowIso()],
    );

    return {
      investigations: Number(investigations.changes),
      remediations: Number(remediations.changes),
      pullRequests: Number(pullRequests.changes),
    };
  });
}

export function toRepo(row: Record<string, unknown>): RepoRow {
  const monitoring = row.monitoring;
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
    monitoring: monitoring === true || monitoring === 't' || monitoring === 'true' || Number(monitoring) === 1,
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
    agent_cmd: row.agent_cmd === null || row.agent_cmd === undefined ? null : String(row.agent_cmd),
    run_meta: row.run_meta === null || row.run_meta === undefined ? null : String(row.run_meta),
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

export async function userSettings(db: Database, userId: string): Promise<UserSettings> {
  const row = await db.get('SELECT agent_cmd FROM user_settings WHERE user_id = $1', [userId]);
  return { agent_cmd: row && row.agent_cmd !== null ? String(row.agent_cmd) : null };
}

export async function setUserAgentCmd(db: Database, userId: string, agentCmd: string | null): Promise<void> {
  await db.run(
    `INSERT INTO user_settings (user_id, agent_cmd, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET agent_cmd = EXCLUDED.agent_cmd, updated_at = EXCLUDED.updated_at`,
    [userId, agentCmd, nowIso()],
  );
}

export async function repoById(db: Database, repoId: string): Promise<RepoRow | null> {
  const row = await db.get('SELECT * FROM repos WHERE id = $1 AND removed_at IS NULL', [repoId]);
  return row ? toRepo(row) : null;
}

export async function installationRowById(db: Database, installationRowId: string): Promise<Record<string, unknown> | null> {
  return db.get('SELECT * FROM installations WHERE id = $1', [installationRowId]);
}

export async function hasActiveRemediationForRepo(db: Database, userId: string, repoId: string): Promise<boolean> {
  const row = await db.get(
    `SELECT 1 FROM jobs WHERE type = 'remediate' AND status IN ('queued','running')
      AND user_id = $1 AND payload->>'repoId' = $2`,
    [userId, repoId],
  );
  return Boolean(row);
}

export async function installationRowByGithubId(db: Database, installationId: number): Promise<Record<string, unknown> | null> {
  return db.get(
    'SELECT * FROM installations WHERE installation_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1',
    [installationId],
  );
}

export async function insertWebhookDelivery(
  db: Database,
  input: { delivery: string; event: string; action: string | null },
): Promise<boolean> {
  const inserted = await db.run(
    `INSERT INTO webhook_events (id, delivery, event, action, received_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (delivery) DO NOTHING`,
    [newId('wh'), input.delivery, input.event, input.action, nowIso()],
  );
  return inserted.changes > 0;
}

export async function listActiveInstallations(db: Database, userId: string): Promise<InstallationRow[]> {
  const rows = await db.all('SELECT * FROM installations WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', [userId]);
  return rows.map((row) => ({
    id: String(row.id),
    user_id: String(row.user_id),
    installation_id: Number(row.installation_id),
    account_login: String(row.account_login),
    account_type: String(row.account_type),
    created_at: String(row.created_at),
    revoked_at: row.revoked_at === null ? null : String(row.revoked_at),
  }));
}

export async function upsertInstallationRow(
  db: Database,
  userId: string,
  installation: { id: number; accountLogin: string; accountType: string },
): Promise<string> {
  const existing = await db.get('SELECT id FROM installations WHERE user_id = $1 AND installation_id = $2', [userId, installation.id]);
  if (existing) {
    await db.run(
      'UPDATE installations SET account_login = $1, account_type = $2, revoked_at = NULL WHERE id = $3',
      [installation.accountLogin, installation.accountType, String(existing.id)],
    );
    return String(existing.id);
  }
  const id = newId('ins');
  await db.run(
    `INSERT INTO installations (id, user_id, installation_id, account_login, account_type, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, userId, installation.id, installation.accountLogin, installation.accountType, nowIso()],
  );
  return id;
}

export async function revokeInstallationForUserGithubId(db: Database, userId: string, installationId: number): Promise<void> {
  await db.run(
    'UPDATE installations SET revoked_at = $1 WHERE user_id = $2 AND installation_id = $3 AND revoked_at IS NULL',
    [nowIso(), userId, installationId],
  );
}

export async function revokeInstallationByGithubId(db: Database, installationId: number): Promise<void> {
  await db.run('UPDATE installations SET revoked_at = $1 WHERE installation_id = $2', [nowIso(), installationId]);
}

export async function removeReposForInstallationGithubId(db: Database, installationId: number): Promise<void> {
  await db.run(
    `UPDATE repos SET removed_at = $1 WHERE installation_id IN (
       SELECT id FROM installations WHERE installation_id = $2
     )`,
    [nowIso(), installationId],
  );
}

export async function removeRepoByFullNameForUser(db: Database, userId: string, fullName: string): Promise<void> {
  await db.run('UPDATE repos SET removed_at = $1 WHERE user_id = $2 AND full_name = $3', [nowIso(), userId, fullName]);
}

export async function listMonitoredReposByFullNameForUser(db: Database, userId: string, fullName: string): Promise<RepoRow[]> {
  const rows = await db.all(
    'SELECT * FROM repos WHERE user_id = $1 AND full_name = $2 AND removed_at IS NULL AND monitoring = TRUE',
    [userId, fullName],
  );
  return rows.map(toRepo);
}

export async function updatePullRequestStateByNumberForRepoFullName(
  db: Database,
  userId: string,
  repoFullName: string,
  number: number,
  state: string,
): Promise<void> {
  await db.run(
    `UPDATE pull_requests SET state = $1, updated_at = $2
     WHERE number = $3 AND repo_id IN (SELECT id FROM repos WHERE user_id = $4 AND full_name = $5)`,
    [state, nowIso(), number, userId, repoFullName],
  );
}

export async function upsertRepoForUser(
  db: Database,
  dataDir: string,
  userId: string,
  input: {
    source: 'local' | 'github';
    installationId: string | null;
    owner: string;
    name: string;
    fullName: string;
    workspace: string;
    defaultBranch: string;
  },
): Promise<{ repoId: string; existed: boolean }> {
  const existing = await db.get('SELECT * FROM repos WHERE user_id = $1 AND full_name = $2', [userId, input.fullName]);
  if (existing) {
    const id = String(existing.id);
    const workspace = input.source === 'local'
      ? input.workspace
      : String(existing.workspace) || input.workspace;
    await db.run(
      'UPDATE repos SET removed_at = NULL, monitoring = TRUE, workspace = $1, default_branch = $2, owner = $3, name = $4, source = $5, installation_id = $6 WHERE id = $7',
      [workspace, input.defaultBranch, input.owner, input.name, input.source, input.installationId, id],
    );
    return { repoId: id, existed: true };
  }
  const id = newId('repo');
  const workspace = input.workspace || join(dataDir, 'workspaces', id);
  await db.run(
    `INSERT INTO repos (id, user_id, installation_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10)`,
    [id, userId, input.installationId, input.source, input.owner, input.name, input.fullName, workspace, input.defaultBranch, nowIso()],
  );
    return { repoId: id, existed: false };
}

/** ------------------------------------------------------------------ runner credentials */

export interface RunnerCredentialRow {
  id: string;
  userId: string;
  repoId: string;
  jobId: string;
  attempt: number;
  nonce: string;
  expiresAt: string;
  consumedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface IssueRunnerCredentialInput {
  userId: string;
  repoId: string;
  jobId: string;
  attempt: number;
  ttlMs?: number;
}

export async function issueRunnerCredential(
  db: Database,
  input: IssueRunnerCredentialInput,
): Promise<{ id: string; nonce: string; expiresAt: string }> {
  const id = newId('rc');
  const nonce = randomToken(24);
  const ttl = input.ttlMs ?? 2 * 60 * 60 * 1000; // 2 hours default
  const expiresAt = new Date(Date.now() + ttl).toISOString();
  const now = nowIso();
  await db.run(
    `INSERT INTO runner_credentials (id, user_id, repo_id, job_id, attempt, nonce, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, input.userId, input.repoId, input.jobId, input.attempt, nonce, expiresAt, now],
  );
  return { id, nonce, expiresAt };
}

export async function getRunnerCredential(
  db: Database,
  nonce: string,
): Promise<RunnerCredentialRow | null> {
  const row = await db.get('SELECT * FROM runner_credentials WHERE nonce = $1', [nonce]);
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    repoId: String(row.repo_id),
    jobId: String(row.job_id),
    attempt: Number(row.attempt),
    nonce: String(row.nonce),
    expiresAt: String(row.expires_at),
    consumedAt: row.consumed_at === null ? null : String(row.consumed_at),
    revokedAt: row.revoked_at === null ? null : String(row.revoked_at),
    createdAt: String(row.created_at),
  };
}

export async function consumeRunnerCredential(
  db: Database,
  nonce: string,
): Promise<boolean> {
  const now = nowIso();
  const result = await db.run(
    `UPDATE runner_credentials SET consumed_at = $1
     WHERE nonce = $2 AND consumed_at IS NULL AND revoked_at IS NULL
       AND expires_at > $3`,
    [now, nonce, now],
  );
  return result.changes > 0;
}

export async function revokeRunnerCredential(
  db: Database,
  nonce: string,
): Promise<void> {
  await db.run(
    `UPDATE runner_credentials SET revoked_at = $1 WHERE nonce = $2`,
    [nowIso(), nonce],
  );
}

export async function listRunnerCredentialsForJob(
  db: Database,
  jobId: string,
): Promise<RunnerCredentialRow[]> {
  const rows = await db.all('SELECT * FROM runner_credentials WHERE job_id = $1 ORDER BY created_at DESC', [jobId]);
  return rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    repoId: String(row.repo_id),
    jobId: String(row.job_id),
    attempt: Number(row.attempt),
    nonce: String(row.nonce),
    expiresAt: String(row.expires_at),
    consumedAt: row.consumed_at === null ? null : String(row.consumed_at),
    revokedAt: row.revoked_at === null ? null : String(row.revoked_at),
    createdAt: String(row.created_at),
  }));
}

export async function cleanupExpiredRunnerCredentials(
  db: Database,
): Promise<number> {
  const now = nowIso();
  const result = await db.run(
    `DELETE FROM runner_credentials WHERE expires_at <= $1`,
    [now],
  );
  return Number(result.changes);
}
