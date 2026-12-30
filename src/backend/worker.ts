import type { Database, JobRow, RepoRow } from './db.ts';
import type { WebConfig } from './config.ts';
import {
  getDriftForUser,
  getPullRequestByIdForUser,
  getRemediationByIdForUser,
  getRemediationIdForDriftForUser,
  markInvestigationFailed,
  markRemediationFailed,
  markRepoSyncFailed,
  reconcileStaleRuns,
  repoById,
  uninvestigatedDriftIds,
  userSettings,
} from './db.ts';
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

async function repoForJob(db: Database, repoId: string): Promise<RepoRow | null> {
  return await repoById(db, repoId);
}

async function agentFor(db: Database, userId: string, config: WebConfig): Promise<string | null> {
  // Per-account commands are a local-evaluation affordance. Production always
  // uses the server environment so a stale row cannot change what runs.
  const override = config.allowLocalAuth ? (await userSettings(db, userId)).agent_cmd : null;
  return override ?? config.agentCmd;
}

async function aiFor(
  db: Database,
  config: WebConfig,
  userId: string,
  repoId: string,
  driftId: string,
  stage: 'investigate' | 'remediate',
  agentCmd: string | null,
): Promise<ResolvedAi | null> {
  return resolveAiForRun({ db, config, userId, repoId, driftId, stage, agentCmd });
}



/**
 * Resolves every job's target through the owning user. A job id alone is never
 * enough to reach another account's data.
 */
export function createHandlers(deps: WorkerDeps): Partial<Record<JobRow['type'], JobHandler>> {
  const { db, config } = deps;

  const syncHandler: JobHandler = async ({ job, report }) => {
    const repo = await repoForJob(db, payloadString(job, 'repoId'));
    if (!repo || repo.user_id !== job.user_id) throw new Error('repository not found for this account');
    try {
      const result = await syncRepository(deps, repo, report);
      if (config.autopilot) {
        const drifts = await uninvestigatedDriftIds(db, repo.id, job.user_id);
        for (const driftId of drifts) {
          await enqueueJob(db, { userId: job.user_id, type: 'investigate', payload: { driftId }, dedupeKey: `investigate:${driftId}` });
        }
      }
      return { ...result };
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
      await markRepoSyncFailed(db, repo.id, message);
      throw error;
    }
  };

  const investigateHandler: JobHandler = async ({ job, report }) => {
    const drift = await getDriftForUser(db, job.user_id, payloadString(job, 'driftId'));
    if (!drift) throw new Error('change not found for this account');
    const repo = await repoForJob(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const agentCmd = await agentFor(db, job.user_id, config);
      const result = await investigateDrift(
        {
          db,
          config,
          agentCmd,
          ai: await aiFor(db, config, job.user_id, repo.id, drift.id, 'investigate', agentCmd),
        },
        drift,
        repo,
        report,
      );
      if (config.autopilot && result.classification === 'affected') {
        const useRunner = runnerModeEnabled(config);
        await enqueueJob(db, {
          userId: job.user_id,
          type: useRunner ? 'dispatch_runner' : 'remediate',
          payload: { driftId: drift.id },
          dedupeKey: `remediate:${drift.id}`,
        });
      }
      return { ...result };
    } catch (error) {
      await markInvestigationFailed(db, drift.id, failureMessage(error));
      throw error;
    }
  };

  const remediateHandler: JobHandler = async ({ job, report }) => {
    const drift = await getDriftForUser(db, job.user_id, payloadString(job, 'driftId'));
    if (!drift) throw new Error('change not found for this account');
    const repo = await repoForJob(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const cmd = await agentFor(db, job.user_id, config);
      const result = await remediateDrift(
        {
          db,
          config,
          agentCmd: cmd,
          ai: await aiFor(db, config, job.user_id, repo.id, drift.id, 'remediate', cmd),
        },
        drift,
        repo,
        report,
      );
      if (config.autopilot && result.proven && repo.source === 'github' && repo.installation_id) {
        await enqueueJob(db, { userId: job.user_id, type: 'create_pr', payload: { driftId: drift.id }, dedupeKey: `pr:${drift.id}` });
      }
      return { ...result };
    } catch (error) {
      await markRemediationFailed(db, drift.id, failureMessage(error));
      throw error;
    }
  };

  const dispatchRunnerHandler: JobHandler = async ({ job, report }) => {
    const drift = await getDriftForUser(db, job.user_id, payloadString(job, 'driftId'));
    if (!drift) throw new Error('change not found for this account');
    const repo = await repoForJob(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    try {
      const result = await dispatchRunnerForDrift(
        { db, config, agentCmd: await agentFor(db, job.user_id, config) },
        drift,
        repo,
        job,
        report,
      );
      return { ...result };
    } catch (error) {
      await markRemediationFailed(db, drift.id, failureMessage(error));
      throw error;
    }
  };

  const createPrHandler: JobHandler = async ({ job, report }) => {
    const drift = await getDriftForUser(db, job.user_id, payloadString(job, 'driftId'));
    if (!drift) throw new Error('change not found for this account');
    const repo = await repoForJob(db, drift.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    const remediationId = await getRemediationIdForDriftForUser(db, drift.id, job.user_id);
    if (!remediationId) throw new Error('no remediation exists for this change');
    const remediation = await getRemediationByIdForUser(db, remediationId, job.user_id);
    if (!remediation) throw new Error('remediation not found');
    const result = await createPullRequestForDrift({ db, config }, drift, repo, remediation, report);
    return { ...result };
  };

  const refreshPrHandler: JobHandler = async ({ job, report }) => {
    const pullRequest = await getPullRequestByIdForUser(db, payloadString(job, 'pullRequestId'), job.user_id);
    if (!pullRequest) throw new Error('pull request not found for this account');
    const repo = await repoForJob(db, pullRequest.repo_id);
    if (!repo) throw new Error('repository was disconnected');
    await report(40, 'reading pull request state from GitHub');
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

function failureMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

export { reconcileStaleRuns };
