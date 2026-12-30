import type {
  Database,
  DriftRow,
  InvestigationRow,
  JobRow,
  PullRequestRow,
  RemediationRow,
  RepoRow,
} from './db.ts';
import {
  getJob,
  getInvestigationForDrift,
  getPullRequestForDrift,
  getRemediationForDrift,
  getRepoRecordById,
  listRemediationPullRequestsForUser,
  listRepos,
  listRepoSources,
  toDrift,
  toJob,
  toRemediation,
  toRepo,
} from './db.ts';
import { kvGet } from './pipeline/shared.ts';

export interface DriftListItem {
  drift: DriftRow;
  repo: RepoRow;
  investigationStatus: string | null;
  classification: string | null;
  confidence: string | null;
  remediationStatus: string | null;
  hasPr: boolean;
}

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function mapDriftRow(row: Record<string, unknown>): DriftListItem {
  return {
    drift: toDrift({
      id: row.d_id,
      repo_id: row.d_repo_id,
      user_id: row.d_user_id,
      provider: row.d_provider,
      event_key: row.event_key,
      source_id: row.source_id,
      source_kind: row.source_kind,
      summary: row.d_summary,
      severity: row.severity,
      detected_at: row.detected_at,
      payload: row.payload,
      impacts: row.impacts,
      created_at: row.d_created_at,
    }),
    repo: toRepo({
      id: row.r_id,
      user_id: row.r_user_id,
      installation_id: row.installation_id,
      source: row.r_source,
      owner: row.owner,
      name: row.r_name,
      full_name: row.full_name,
      workspace: row.workspace,
      default_branch: row.default_branch,
      monitoring: row.monitoring,
      created_at: row.r_created_at,
      removed_at: row.removed_at,
      last_synced_at: row.last_synced_at,
      last_sync_status: row.last_sync_status,
      last_sync_error: row.last_sync_error,
    }),
    investigationStatus: textOrNull(row.inv_status),
    classification: textOrNull(row.inv_classification),
    confidence: textOrNull(row.inv_confidence),
    remediationStatus: textOrNull(row.rem_status),
    hasPr: row.pr_id !== null && row.pr_id !== undefined,
  };
}

const DRIFT_SELECT = `
  SELECT
    d.id AS d_id, d.repo_id AS d_repo_id, d.user_id AS d_user_id, d.provider AS d_provider,
    d.event_key, d.source_id, d.source_kind, d.summary AS d_summary, d.severity, d.detected_at,
    d.payload, d.impacts, d.created_at AS d_created_at,
    r.id AS r_id, r.user_id AS r_user_id, r.installation_id, r.source AS r_source, r.owner,
    r.name AS r_name, r.full_name, r.workspace, r.default_branch, r.monitoring,
    r.created_at AS r_created_at, r.removed_at, r.last_synced_at, r.last_sync_status, r.last_sync_error,
    i.status AS inv_status, i.classification AS inv_classification, i.confidence AS inv_confidence,
    rem.status AS rem_status, pr.id AS pr_id
  FROM drift_events d
  JOIN repos r ON r.id = d.repo_id
  LEFT JOIN investigations i ON i.drift_id = d.id
  LEFT JOIN remediations rem ON rem.drift_id = d.id
  LEFT JOIN pull_requests pr ON pr.remediation_id = rem.id
  WHERE d.user_id = $1 AND r.removed_at IS NULL
`;

export type DriftFilter = 'all' | 'breaking' | 'affected' | 'needs_review' | 'not_affected' | 'attention' | 'proven' | 'discovering' | 'awaiting_review';

export async function listDrift(db: Database, userId: string, options: { limit?: number; filter?: DriftFilter; repoId?: string } = {}): Promise<DriftListItem[]> {
  const clauses: string[] = [];
  const params: (string | number)[] = [userId];
  if (options.repoId) {
    params.push(options.repoId);
    clauses.push(`AND d.repo_id = $${params.length}`);
  }
  const filter = options.filter ?? 'all';
  if (filter === 'breaking') clauses.push("AND d.severity = 'breaking'");
  if (filter === 'affected') clauses.push("AND i.classification = 'affected'");
  if (filter === 'needs_review') clauses.push("AND (i.classification = 'potentially_affected' OR i.status = 'needs_review' OR i.id IS NULL)");
  if (filter === 'not_affected') clauses.push("AND i.classification = 'not_affected'");
  if (filter === 'attention') clauses.push("AND (i.id IS NULL OR i.classification = 'potentially_affected' OR i.status = 'needs_review' OR (i.classification = 'affected' AND (rem.id IS NULL OR rem.status <> 'proven')))");
  if (filter === 'proven') clauses.push("AND rem.status = 'proven'");
  const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
  params.push(limit);
  const sql = `${DRIFT_SELECT} ${clauses.join(' ')} ORDER BY d.detected_at DESC LIMIT $${params.length}`;
  return (await db.all(sql, params)).map(mapDriftRow);
}

export async function getDriftDetail(db: Database, userId: string, driftId: string): Promise<{
  item: DriftListItem;
  investigation: InvestigationRow | null;
  remediation: RemediationRow | null;
  pullRequest: PullRequestRow | null;
} | null> {
  const row = await db.get(`${DRIFT_SELECT} AND d.id = $2`, [userId, driftId]);
  if (!row) return null;
  const item = mapDriftRow(row);
  return {
    item,
    investigation: await getInvestigationForDrift(db, item.drift.id),
    remediation: await getRemediationForDrift(db, item.drift.id),
    pullRequest: await getPullRequestForDrift(db, item.drift.id),
  };
}

export interface DashboardCounts {
  repositories: number;
  providers: number;
  changes: number;
  breaking: number;
  needsAttention: number;
  runningInvestigations: number;
  proposedFixes: number;
  openPullRequests: number;
}

async function discoveredProviderNames(db: Database, repoId: string): Promise<string[]> {
  const value = await kvGet(db, repoId, 'discovery-result');
  if (value === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return []; }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const providers = Reflect.get(parsed, 'providers');
  if (!Array.isArray(providers)) return [];
  const out: string[] = [];
  for (const item of providers) {
    if (typeof item !== 'object' || item === null) continue;
    const name = Reflect.get(item, 'name');
    if (typeof name === 'string' && name.length > 0) out.push(name);
  }
  return out;
}

export async function dashboardCounts(db: Database, userId: string): Promise<DashboardCounts> {
  const repos = await listRepos(db, userId);
  let providers = 0;
  for (const repo of repos) {
    const names = new Set((await listRepoSources(db, repo.id)).map((source) => source.provider));
    for (const name of await discoveredProviderNames(db, repo.id)) names.add(name);
    providers += names.size;
  }
  const driftCounts = await db.get(
    `SELECT COUNT(*) AS total,
       SUM(CASE WHEN d.severity = 'breaking' THEN 1 ELSE 0 END) AS breaking
     FROM drift_events d JOIN repos r ON r.id = d.repo_id
     WHERE d.user_id = $1 AND r.removed_at IS NULL`,
    [userId],
  );
  const attention = await db.get(
    `SELECT COUNT(*) AS total FROM drift_events d
     JOIN repos r ON r.id = d.repo_id
     LEFT JOIN investigations i ON i.drift_id = d.id
     WHERE d.user_id = $1 AND r.removed_at IS NULL AND (
       i.id IS NULL
       OR i.classification = 'potentially_affected'
       OR i.status = 'needs_review'
       OR (i.classification = 'affected' AND NOT EXISTS (SELECT 1 FROM remediations rem WHERE rem.drift_id = d.id AND rem.status = 'proven'))
     )`,
    [userId],
  );
  const investigations = await db.get(
    "SELECT COUNT(*) AS total FROM investigations WHERE user_id = $1 AND status = 'running'",
    [userId],
  );
  const fixes = await db.get("SELECT COUNT(*) AS total FROM remediations WHERE user_id = $1 AND status = 'proven'", [userId]);
  const prs = await db.get(
    "SELECT COUNT(*) AS total FROM pull_requests WHERE user_id = $1 AND status = 'created' AND (state IS NULL OR state = 'open')",
    [userId],
  );
  return {
    repositories: repos.length,
    providers,
    changes: Number(driftCounts?.total ?? 0),
    breaking: Number(driftCounts?.breaking ?? 0),
    needsAttention: Number(attention?.total ?? 0),
    runningInvestigations: Number(investigations?.total ?? 0),
    proposedFixes: Number(fixes?.total ?? 0),
    openPullRequests: Number(prs?.total ?? 0),
  };
}

export async function recentJobs(db: Database, userId: string, limit = 8): Promise<JobRow[]> {
  const rows = await db.all('SELECT * FROM jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [
    userId,
    Math.max(1, Math.min(limit, 50)),
  ]);
  return rows.map((row) => toJob(row));
}

export type JobPayloadKey = 'repoId' | 'driftId' | 'pullRequestId';

export async function activeJobFor(db: Database, userId: string, type: JobRow['type'], key: JobPayloadKey, value: string): Promise<JobRow | null> {
  const row = await db.get(
    `SELECT * FROM jobs WHERE user_id = $1 AND type = $2 AND status IN ('queued','running')
       AND payload->>$3 = $4
     ORDER BY created_at DESC LIMIT 1`,
    [userId, type, key, value],
  );
  return row ? toJob(row) : null;
}

export interface ActiveJobSummary {
  id: string;
  type: string;
  status: string;
  progress: number;
  message: string;
}

export async function activeJobForTarget(
  db: Database,
  userId: string,
  key: 'repoId' | 'driftId',
  value: string,
): Promise<ActiveJobSummary | null> {
  const row = await db.get(
    `SELECT id, type, status, progress, message FROM jobs
     WHERE user_id = $1 AND status IN ('queued','running') AND payload->>$2 = $3
     ORDER BY created_at DESC LIMIT 1`,
    [userId, key, value],
  );
  if (!row || typeof row['id'] !== 'string') return null;
  return {
    id: row['id'],
    type: String(row['type'] ?? ''),
    status: String(row['status'] ?? ''),
    progress: Number(row['progress'] ?? 0),
    message: String(row['message'] ?? ''),
  };
}

export async function jobScoped(db: Database, userId: string, jobId: string): Promise<JobRow | null> {
  const job = await getJob(db, jobId);
  return job && job.user_id === userId ? job : null;
}

export interface RepoSummary {
  repo: RepoRow;
  providers: string[];
  sources: number;
  changes: number;
  breaking: number;
}

export async function repoSummaries(db: Database, userId: string): Promise<RepoSummary[]> {
  const repos = await listRepos(db, userId);
  const summaries: RepoSummary[] = [];
  for (const repo of repos) {
    const sources = await listRepoSources(db, repo.id);
    const counts = await db.get(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN severity = 'breaking' THEN 1 ELSE 0 END) AS breaking
       FROM drift_events WHERE repo_id = $1`,
      [repo.id],
    );
    const names = new Set(sources.map((source) => source.provider));
    for (const name of await discoveredProviderNames(db, repo.id)) names.add(name);
    summaries.push({
      repo,
      providers: [...names],
      sources: sources.length,
      changes: Number(counts?.total ?? 0),
      breaking: Number(counts?.breaking ?? 0),
    });
  }
  return summaries;
}

export async function pullRequestsForUser(db: Database, userId: string): Promise<{ pr: PullRequestRow; repo: RepoRow; driftId: string; summary: string }[]> {
  const rows = await listRemediationPullRequestsForUser(db, userId);
  const out: { pr: PullRequestRow; repo: RepoRow; driftId: string; summary: string }[] = [];
  for (const row of rows) {
    const repo = await getRepoRecordById(db, row.repoId);
    if (!repo) continue;
    out.push({ pr: row.pr, repo, driftId: row.driftId, summary: row.summary });
  }
  return out;
}

export { toRemediation };

export async function latestActiveJob(db: Database, userId: string): Promise<JobRow | null> {
  const row = await db.get(
    "SELECT * FROM jobs WHERE user_id = $1 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
  return row ? toJob(row) : null;
}
