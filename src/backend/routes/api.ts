import { getJob } from '../db.ts';
import { authFromRequest } from '../auth.ts';
import { readRawBody, Router, sendJson } from '../http.ts';
import { enqueueJob } from '../jobs.ts';
import { jobScoped } from '../queries.ts';
import { runnerJobFromRow } from '../pipeline/runnerDispatch.ts';
import { applyRunnerResult } from '../pipeline/runnerCallback.ts';
import {
  RUNNER_JOB_HEADER,
  RUNNER_SIGNATURE_HEADER,
  deriveJobToken,
  isExpired,
  parseRunnerResult,
  tokenMatches,
  verifyWithToken,
} from '../../runner/protocol.ts';

import { parseResult, type AppContext } from './context.ts';

export function registerApiRoutes(router: Router, app: AppContext): void {
  const { db, config, githubReady } = app;

  // ------------------------------------------------------------------- json

  router.get('/api/jobs/:id', (req, res, ctx) => {
    const auth = authFromRequest(db, req, config.secret);
    if (!auth) {
      sendJson(res, 401, { error: 'authentication required' });
      return;
    }
    const job = jobScoped(db, auth.user.id, ctx.params.id);
    if (!job) {
      sendJson(res, 404, { error: 'job not found' });
      return;
    }
    sendJson(res, 200, {
      id: job.id,
      type: job.type,
      status: job.status,
      progress: job.progress,
      message: job.message,
      error: job.error,
      attempt: job.attempt,
      maxAttempts: job.max_attempts,
      result: parseResult(job.result),
    });
  });

  router.get('/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, githubApp: githubReady, agent: config.agentCmd !== null });
  });

  // --------------------------------------------------------------- runner

  // A runner fetches the full job (baseline + contracts) with its per-job
  // token. GitHub repository_dispatch carries only this small envelope so it
  // never hits GitHub's payload-size limit.
  router.get('/api/runner/jobs/:id', (req, res, ctx) => {
    const job = getJob(db, ctx.params.id);
    if (!job || job.type !== 'dispatch_runner') {
      sendJson(res, 404, { error: 'runner job not found' });
      return;
    }
    const authHeader = String(req.headers.authorization ?? '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerToken = req.headers['x-driftlock-job-token'];
    const provided = bearer ?? (typeof headerToken === 'string' ? headerToken : null);
    if (!tokenMatches(deriveJobToken(config.secret, job.id), provided)) {
      sendJson(res, 401, { error: 'invalid runner token' });
      return;
    }
    const stored = runnerJobFromRow(job);
    if (!stored) {
      sendJson(res, 404, { error: 'runner job is not available' });
      return;
    }
    if (isExpired(stored.expiresAt)) {
      sendJson(res, 410, { error: 'runner job has expired' });
      return;
    }
    sendJson(res, 200, stored.job);
  });

  // Runners sign their result with the per-job token. The server derives the
  // same token from its secret, so the master secret never leaves the server.
  router.post('/api/runner/callback', async (req, res) => {
    const raw = await readRawBody(req, 10 * 1024 * 1024);
    const body = raw.toString('utf8');
    const headerJob = req.headers[RUNNER_JOB_HEADER];
    const jobId = typeof headerJob === 'string' ? headerJob : '';
    if (!jobId) {
      sendJson(res, 400, { error: 'missing runner job header' });
      return;
    }
    const job = getJob(db, jobId);
    if (!job || job.type !== 'dispatch_runner') {
      sendJson(res, 404, { error: 'runner job not found' });
      return;
    }
    const signature = req.headers[RUNNER_SIGNATURE_HEADER];
    if (!verifyWithToken(deriveJobToken(config.secret, job.id), body, typeof signature === 'string' ? signature : null)) {
      sendJson(res, 401, { error: 'invalid signature' });
      return;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    const result = parseRunnerResult(parsed);
    if (!result) {
      sendJson(res, 400, { error: 'invalid runner result' });
      return;
    }
    try {
      const outcome = applyRunnerResult(db, job, result);
      if (config.autopilot && outcome.proven) {
        const rem = db.prepare('SELECT * FROM remediations WHERE id = ?').get(outcome.remediationId) as Record<string, unknown> | undefined;
        if (rem) {
          const repoRow = db.prepare('SELECT * FROM repos WHERE id = ?').get(String(rem.repo_id)) as Record<string, unknown> | undefined;
          const existingPr = db.prepare('SELECT id FROM pull_requests WHERE remediation_id = ?').get(outcome.remediationId);
          if (repoRow && !existingPr && repoRow.source === 'github' && repoRow.installation_id) {
            enqueueJob(db, { userId: String(rem.user_id), type: 'create_pr', payload: { driftId: String(rem.drift_id) }, dedupeKey: `pr:${String(rem.drift_id)}` });
          }
        }
      }
      sendJson(res, 200, { ok: true, ...outcome });
    } catch (error) {
      sendJson(res, 409, { error: error instanceof Error ? error.message : String(error) });
    }
  });
}
