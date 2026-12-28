import type { Database, DriftRow, JobRow, PullRequestRow, RemediationRow } from './db.ts';
import type { WebConfig } from './config.ts';
import { repoById, toDrift, toPullRequest, toRemediation, userSettings } from './db.ts';
import { syncRepository } from './pipeline/sync.ts';
import { investigateDrift } from './pipeline/investigate.ts';
import { remediateDrift } from './pipeline/remediate.ts';
import { dispatchRunnerForDrift } from './pipeline/runnerDispatch.ts';
import { createPullRequestForDrift, refreshPullRequestState } from './pipeline/pullRequest.ts';
import { enqueueJob } from './jobs.ts';
import type { JobHandler } from './jobs.ts';
import { runnerModeEnabled } from './config.ts';
import { resolveAiForRun } from './ai/credentials.ts';
import type { ResolvedAi } from './ai/types.ts';

export interface WorkerDeps {
  db: Database;
  config: WebConfig;
}

function payloadString(job: JobRow, key: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(job.payload); } catch { parsed = null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`job payload is not an object`);
  }
  const value = (parsed as Record<string, unknown>)[key];
  if (typeof value !== 'string' || value.length === 0) throw new Error(`job payload is missing ${key}`);
  return value;
}

function agentFor(db: Database, userId: string, config: WebConfig): string | null {
  // Per-account commands are a local-evaluation affordance. Production always
  // uses the server environment so a stale row cannot change what runs.
  const override = config.allowLocalAuth ? userSettings(db, userId).agent_cmd : null;
  return override ?? config.agentCmd;
}

function aiFor(
  db: Database,
  config: WebConfig,
  userId: string,
  repoId: string,
  driftId: string,
  stage: 'investigate' | 'remediate',
  agentCmd: string | null,
): ResolvedAi | null {
  return resolveAiForRun({ db, config, userId, repoId, driftId, stage, agentCmd });
}

function driftById(db: Database, driftId: string, userId: string): DriftRow | null {
  const row = db.prepare('SELECT * FROM drift_events WHERE id = ? AND user_id = ?').get(driftId, userId);
  return row ? toDrift(row) : null;
}

function remediationById(db: Database, remediationId: string, userId: string): RemediationRow | null {
  const row = db.prepare('SELECT * FROM remediations WHERE id = ? AND user_id = ?').get(remediationId, userId);
  return row ? toRemediation(row) : null;
}

function pullRequestById(db: Database, pullRequestId: string, userId: string): PullRequestRow | null {
  const row = db.prepare('SELECT * FROM pull_requests WHERE id = ? AND user_id = ?').get(pullRequestId, userId);
  return row ? toPullRequest(row) : null;
}

/**
 * Resolves every job's target through the owning user. A job id alone is never
 * enough to reach another account's data.
 */
export function createHandlers(deps: WorkerDeps): Partial<Record<JobRow['type'], JobHandler>> {
  const { db, config } = deps;

  const syncHandler: JobHandler = async ({ job, report }) => {
    const repo = repoById(db, payloadString(job, 'repoId'));
    if (!repo || repo.user_id !== job.user_id) throw new Error('repository not found for this account');
    try {
      const result = await syncRepository(deps, repo, report);
      if (config.autopilot) {
        const drifts = db.prepare(
          `SELECT d.id FROM drift_events d
           LEFT JOIN investigations i ON i.drift_id = d.id
           WHERE d.repo_id = ? AND d.user_id = ? AND i.id IS NULL
           ORDER BY d.detected_at DESC LIMIT 20`
        ).all(repo.id, job.user_id) as Array<{ id: string }>;
        for (const drift of drifts) {
          enqueueJob(db, { userId: job.user_id, type: 'investigate', payload: { driftId: String(drift.id) }, dedupeKey: `investigate:${String(drift.id)}` });
        }
      }
      return { ...result };
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
      db.prepare("UPDATE repos SET last_sync_status = 'error', last_sync_error = ? WHERE id = ?")
        .run(message, repo.id);
      throw error;
    }
  };

  const investigateHandler: JobHandler = async ({ job, report }) => {
    const drift = driftById(db, payloadString(job, 'driftId'), job.user_id);
    if (!drift) throw new Error('change not found for this account');
    const repo = repoById(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const result = await investigateDrift(
        {
          db,
          config,
          agentCmd: agentFor(db, job.user_id, config),
          ai: aiFor(db, config, job.user_id, repo.id, drift.id, 'investigate', agentFor(db, job.user_id, config)),
        },
        drift,
        repo,
        report,
      );
      if (config.autopilot && result.classification === 'affected') {
        const useRunner = runnerModeEnabled(config);
        enqueueJob(db, {
          userId: job.user_id,
          type: useRunner ? 'dispatch_runner' : 'remediate',
          payload: { driftId: drift.id },
          dedupeKey: `remediate:${drift.id}`,
        });
      }
      return { ...result };
    } catch (error) {
      markInvestigationFailed(db, drift.id, error);
      throw error;
    }
  };

  const remediateHandler: JobHandler = async ({ job, report }) => {
    const drift = driftById(db, payloadString(job, 'driftId'), job.user_id);
    if (!drift) throw new Error('change not found for this account');
    const repo = repoById(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const cmd = agentFor(db, job.user_id, config);
      const result = await remediateDrift(
        {
          db,
          config,
          agentCmd: cmd,
          ai: aiFor(db, config, job.user_id, repo.id, drift.id, 'remediate', cmd),
        },
        drift,
        repo,
        report,
      );
      if (config.autopilot && result.proven && repo.source === 'github' && repo.installation_id) {
        enqueueJob(db, { userId: job.user_id, type: 'create_pr', payload: { driftId: drift.id }, dedupeKey: `pr:${drift.id}` });
      }
      return { ...result };
    } catch (error) {
      markRemediationFailed(db, drift.id, error);
      throw error;
    }
  };

  const dispatchRunnerHandler: JobHandler = async ({ job, report }) => {
    const drift = driftById(db, payloadString(job, 'driftId'), job.user_id);
    if (!drift) throw new Error('change not found for this account');
    const repo = repoById(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const result = await dispatchRunnerForDrift(
        { db, config, agentCmd: agentFor(db, job.user_id, config) },
        drift,
        repo,
        job,
        report,
      );
      return { ...result };
    } catch (error) {
      markRemediationFailed(db, drift.id, error);
      throw error;
    }
  };

  const createPrHandler: JobHandler = async ({ job, report }) => {
    const drift = driftById(db, payloadString(job, 'driftId'), job.user_id);
    if (!drift) throw new Error('change not found for this account');
    const repo = repoById(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    const row = db.prepare('SELECT * FROM remediations WHERE drift_id = ? AND user_id = ?').get(drift.id, job.user_id);
    if (!row) throw new Error('no remediation exists for this change');
    const remediation = remediationById(db, String(row.id), job.user_id);
    if (!remediation) throw new Error('remediation not found');
    const result = await createPullRequestForDrift({ db, config }, drift, repo, remediation, report);
    return { ...result };
  };

  const refreshPrHandler: JobHandler = async ({ job, report }) => {
    const pullRequest = pullRequestById(db, payloadString(job, 'pullRequestId'), job.user_id);
    if (!pullRequest) throw new Error('pull request not found for this account');
    const repo = repoById(db, pullRequest.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    report(40, 'reading pull request state from GitHub');
    const result = await refreshPullRequestState({ db, config }, pullRequest, repo);
    return { ...result };
  };

  return {
    sync_repo: syncHandler,
    investigate: investigateHandler,
    remediate: remediateHandler,
    dispatch_runner: dispatchRunnerHandler,
    create_pr: createPrHandler,
    refresh_pr: refreshPrHandler,
  };
}

function markInvestigationFailed(db: Database, driftId: string, error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  db.prepare(`
    UPDATE investigations SET status = 'failed', error = ?, finished_at = ?
    WHERE drift_id = ? AND status = 'running'
  `).run(message, new Date().toISOString(), driftId);
}

function markRemediationFailed(db: Database, driftId: string, error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  db.prepare(`
    UPDATE remediations SET status = 'failed', error = ?, finished_at = ?
    WHERE drift_id = ? AND status IN ('running', 'verifying')
  `).run(message, new Date().toISOString(), driftId);
}

/**
 * A restart can leave a row `running` with no live job. The job is failed by
 * the queue recovery; this makes the run itself honest instead of spinning.
 */
export function reconcileStaleRuns(db: Database): { investigations: number; remediations: number; pullRequests: number } {
  const investigations = db.prepare(`
    UPDATE investigations SET status = 'failed', error = 'interrupted; re-run the investigation', finished_at = ?
    WHERE status = 'running' AND NOT EXISTS (
      SELECT 1 FROM jobs j WHERE j.type = 'investigate' AND j.status IN ('queued','running')
        AND json_extract(j.payload, '$.driftId') = investigations.drift_id
    )
  `).run(new Date().toISOString());

  const remediations = db.prepare(`
    UPDATE remediations SET status = 'failed', error = 'interrupted; re-run the remediation', finished_at = ?
    WHERE status = 'running' AND NOT EXISTS (
      SELECT 1 FROM jobs j WHERE j.type IN ('remediate', 'dispatch_runner') AND j.status IN ('queued','running')
        AND json_extract(j.payload, '$.driftId') = remediations.drift_id
    )
  `).run(new Date().toISOString());

  const pullRequests = db.prepare(`
    UPDATE pull_requests SET status = 'failed', error = 'interrupted; retry the pull request', updated_at = ?
    WHERE status = 'creating' AND NOT EXISTS (
      SELECT 1 FROM jobs j WHERE j.type = 'create_pr' AND j.status IN ('queued','running')
        AND json_extract(j.payload, '$.driftId') = (SELECT drift_id FROM remediations r WHERE r.id = pull_requests.remediation_id)
    )
  `).run(new Date().toISOString());

  return {
    investigations: Number(investigations.changes),
    remediations: Number(remediations.changes),
    pullRequests: Number(pullRequests.changes),
  };
}
