import type {
  Database,
  DriftRow,
  InvestigationRow,
  JobRow,
  PullRequestRow,
  RemediationRow,
  RepoRow,
} from './db.ts';
import { getJob, getInvestigationForDrift, getPullRequestForDrift, getRemediationForDrift, listRepos, listRepoSources, toDrift, toJob, toPullRequest, toRemediation, toRepo } from './db.ts';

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
  WHERE d.user_id = ? AND r.removed_at IS NULL
`;

export type DriftFilter = 'all' | 'breaking' | 'affected' | 'needs_review' | 'not_affected' | 'attention' | 'proven' | 'discovering' | 'awaiting_review';

export function listDrift(db: Database, userId: string, options: { limit?: number; filter?: DriftFilter; repoId?: string } = {}): DriftListItem[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [userId];
  if (options.repoId) { clauses.push('AND d.repo_id = ?'); params.push(options.repoId); }
  const filter = options.filter ?? 'all';
  if (filter === 'breaking') clauses.push("AND d.severity = 'breaking'");
  if (filter === 'affected') clauses.push("AND i.classification = 'affected'");
  if (filter === 'needs_review') clauses.push("AND (i.classification = 'potentially_affected' OR i.status = 'needs_review' OR i.id IS NULL)");
  if (filter === 'not_affected') clauses.push("AND i.classification = 'not_affected'");
  if (filter === 'attention') clauses.push("AND (i.id IS NULL OR i.classification = 'potentially_affected' OR i.status = 'needs_review' OR (i.classification = 'affected' AND (rem.id IS NULL OR rem.status <> 'proven')))");
  if (filter === 'proven') clauses.push("AND rem.status = 'proven'");
  const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
  const sql = `${DRIFT_SELECT} ${clauses.join(' ')} ORDER BY d.detected_at DESC LIMIT ${limit}`;
  return db.prepare(sql).all(...params).map(mapDriftRow);
}

export function getDriftDetail(db: Database, userId: string, driftId: string): {
  item: DriftListItem;
  investigation: InvestigationRow | null;
  remediation: RemediationRow | null;
  pullRequest: PullRequestRow | null;
} | null {
  const row = db.prepare(`${DRIFT_SELECT} AND d.id = ?`).get(userId, driftId);
  if (!row) return null;
  const item = mapDriftRow(row);
  return {
    item,
    investigation: getInvestigationForDrift(db, item.drift.id),
    remediation: getRemediationForDrift(db, item.drift.id),
    pullRequest: getPullRequestForDrift(db, item.drift.id),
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

function discoveredProviderNames(db: Database, repoId: string): string[] {
  const row = db.prepare('SELECT value FROM repo_kv WHERE repo_id = ? AND key = ?').get(repoId, 'discovery-result');
  if (!row || typeof row.value !== 'string') return [];
  let parsed: unknown;
  try { parsed = JSON.parse(row.value); } catch { return []; }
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

export function dashboardCounts(db: Database, userId: string): DashboardCounts {
  const repos = listRepos(db, userId);
  let providers = 0;
  for (const repo of repos) {
    const names = new Set(listRepoSources(db, repo.id).map((source) => source.provider));
    for (const name of discoveredProviderNames(db, repo.id)) names.add(name);
    providers += names.size;
  }
  const driftCounts = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN d.severity = 'breaking' THEN 1 ELSE 0 END) AS breaking
    FROM drift_events d JOIN repos r ON r.id = d.repo_id
    WHERE d.user_id = ? AND r.removed_at IS NULL
  `).get(userId);
  const attention = db.prepare(`
    SELECT COUNT(*) AS total FROM drift_events d
    JOIN repos r ON r.id = d.repo_id
    LEFT JOIN investigations i ON i.drift_id = d.id
    WHERE d.user_id = ? AND r.removed_at IS NULL AND (
      i.id IS NULL
      OR i.classification = 'potentially_affected'
      OR i.status = 'needs_review'
      OR (i.classification = 'affected' AND NOT EXISTS (SELECT 1 FROM remediations rem WHERE rem.drift_id = d.id AND rem.status = 'proven'))
    )
  `).get(userId);
  const investigations = db.prepare("SELECT COUNT(*) AS total FROM investigations WHERE user_id = ? AND status = 'running'").get(userId);
  const fixes = db.prepare("SELECT COUNT(*) AS total FROM remediations WHERE user_id = ? AND status = 'proven'").get(userId);
  const prs = db.prepare("SELECT COUNT(*) AS total FROM pull_requests WHERE user_id = ? AND status = 'created' AND (state IS NULL OR state = 'open')").get(userId);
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

export function recentJobs(db: Database, userId: string, limit = 8): JobRow[] {
  return db.prepare('SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, Math.max(1, Math.min(limit, 50)))
    .map((row) => toJob(row));
}

export type JobPayloadKey = 'repoId' | 'driftId' | 'pullRequestId';

export function activeJobFor(db: Database, userId: string, type: JobRow['type'], key: JobPayloadKey, value: string): JobRow | null {
  const column = `json_extract(payload, '$.${key}')`;
  const row = db.prepare(`
    SELECT * FROM jobs WHERE user_id = ? AND type = ? AND status IN ('queued','running') AND ${column} = ?
    ORDER BY created_at DESC LIMIT 1
  `).get(userId, type, value);
  return row ? toJob(row) : null;
}

export function jobScoped(db: Database, userId: string, jobId: string): JobRow | null {
  const job = getJob(db, jobId);
  return job && job.user_id === userId ? job : null;
}

export interface RepoSummary {
  repo: RepoRow;
  providers: string[];
  sources: number;
  changes: number;
  breaking: number;
}

export function repoSummaries(db: Database, userId: string): RepoSummary[] {
  return listRepos(db, userId).map((repo) => {
    const sources = listRepoSources(db, repo.id);
    const counts = db.prepare(`
      SELECT COUNT(*) AS total, SUM(CASE WHEN severity = 'breaking' THEN 1 ELSE 0 END) AS breaking
      FROM drift_events WHERE repo_id = ?
    `).get(repo.id);
    const names = new Set(sources.map((source) => source.provider));
    for (const name of discoveredProviderNames(db, repo.id)) names.add(name);
    return {
      repo,
      providers: [...names],
      sources: sources.length,
      changes: Number(counts?.total ?? 0),
      breaking: Number(counts?.breaking ?? 0),
    };
  });
}

export function pullRequestsForUser(db: Database, userId: string): { pr: PullRequestRow; repo: RepoRow; driftId: string; summary: string }[] {
  const rows = db.prepare(`
    SELECT pr.*, r.id AS r_id, d.id AS drift_id, d.summary AS drift_summary
    FROM pull_requests pr
    JOIN remediations rem ON rem.id = pr.remediation_id
    JOIN drift_events d ON d.id = rem.drift_id
    JOIN repos r ON r.id = pr.repo_id
    WHERE pr.user_id = ? AND r.removed_at IS NULL
    ORDER BY pr.created_at DESC
  `).all(userId);
  const out: { pr: PullRequestRow; repo: RepoRow; driftId: string; summary: string }[] = [];
  for (const row of rows) {
    const repoRow = db.prepare('SELECT * FROM repos WHERE id = ?').get(String(row.repo_id));
    if (!repoRow) continue;
    out.push({
      pr: toPullRequest({ ...row, id: row.id }),
      repo: toRepo(repoRow),
      driftId: String(row.drift_id),
      summary: String(row.drift_summary ?? ''),
    });
  }
  return out;
}

export { toRemediation };

export function latestActiveJob(db: Database, userId: string): JobRow | null {
  const row = db.prepare("SELECT * FROM jobs WHERE user_id = ? AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1").get(userId);
  return row ? toJob(row) : null;
}
