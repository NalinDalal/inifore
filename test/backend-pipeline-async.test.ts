import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database, JobRow } from '../be/src/backend/db.ts';
import {
  beginInvestigation,
  beginPullRequestCreation,
  beginRemediation,
  completeRemediation,
  failRemediation,
  finishInvestigation,
  getDriftForUser,
  getInvestigationForDrift,
  getInvestigationForDriftForUser,
  getJob,
  getPullRequestByRemediation,
  getPullRequestByIdForUser,
  getPullRequestForDrift,
  getRemediationByIdForUser,
  getRemediationForDrift,
  getRemediationIdForDriftForUser,
  listRemediationPullRequestsForUser,
  markInvestigationFailed,
  markPullRequestCreated,
  markPullRequestFailed,
  markRemediationFailed,
  markRemediationNotProven,
  markRemediationVerifying,
  nowIso,
  setRemediationRunContext,
  updatePullRequestStateFromGitHub,
} from '../be/src/backend/db.ts';
import { appendRemediationEvent, listRemediationEvents } from '../be/src/backend/pipeline/events.ts';
import { applyRunnerResult } from '../be/src/backend/pipeline/runnerCallback.ts';
import { getDriftDetail, listDrift, pullRequestsForUser } from '../be/src/backend/queries.ts';
import type { RunnerResult } from '../src/runner/protocol.ts';
import { instrumentDatabase, openTestDatabase } from './helpers/postgres.ts';

async function seedCore(db: Database): Promise<void> {
  const now = nowIso();
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'one', now]);
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u2', 'two', now]);
  await db.run(`
    INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
    VALUES ('r1', 'u1', 'local', 'o', 'one', 'o/one', '/tmp/one', $1)
  `, [now]);
  await db.run(`
    INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
    VALUES ('r2', 'u2', 'local', 'o', 'two', 'o/two', '/tmp/two', $1)
  `, [now]);
  await db.run(`
    INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES ('d1', 'r1', 'u1', 'Stripe', 'k1', 'src1', 'spec', 'Stripe: amount_paid changed', 'breaking', $1, '{}', '[]', $2)
  `, [now, now]);
  await db.run(`
    INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
    VALUES ('d2', 'r2', 'u2', 'Stripe', 'k2', 'src2', 'spec', 'Stripe: other change', 'breaking', $1, '{}', '[]', $2)
  `, [now, now]);
}

function completionInput() {
  return {
    status: 'succeeded' as const,
    classification: 'affected' as const,
    confidence: 'high' as const,
    summary: 'affected call site',
    impactedFiles: '["src/a.ts"]',
    decision: '{"classification":"affected"}',
    packetPath: '/tmp/packet.json',
    logPath: '/tmp/agent.log',
    runMeta: '{"agent":"test"}',
    verifiedLocations: '["src/a.ts"]',
    error: null,
    finishedAt: '2026-01-01T00:05:00.000Z',
  };
}

function remediationReport(proven: boolean): NonNullable<RunnerResult['report']> {
  return {
    proven,
    attested: proven,
    needsHumanReview: !proven,
    stopReason: proven ? 'proven' : 'gates_failed',
    rounds: [{ round: 1, testExit: 0, proof: null, note: 'tests passed' }],
    changedFiles: ['src/a.ts'],
    integrity: { preserved: true, missingTitles: [], addedTitles: [] },
    proof: {
      proven,
      gates: [
        { name: 'red', passed: proven, detail: 'base failed' },
        { name: 'green', passed: proven, detail: 'fix passed' },
        { name: 'conformance', passed: proven, detail: 'contract reads remain' },
      ],
    },
    unverified: proven ? [] : ['proof gates did not pass'],
    agentProof: null,
    proofMode: 'deterministic',
  };
}

function runnerResult(jobId: string, overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    version: 1,
    jobId,
    status: 'succeeded',
    reason: null,
    report: remediationReport(true),
    branch: 'fix/amount-paid',
    patch: 'diff --git a/src/a.ts b/src/a.ts\n+fixed\n',
    changedFiles: ['src/a.ts'],
    files: [{ path: 'src/a.ts', content: 'fixed' }],
    prUrl: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
    ...overrides,
  };
}

async function seedRunnerJob(
  db: Database,
  input: { jobId?: string; userId?: string; remediationId: string; expiresAt?: string },
): Promise<JobRow> {
  const id = input.jobId ?? 'job_runner_1';
  const now = nowIso();
  const payload = JSON.stringify({
    remediationId: input.remediationId,
    expiresAt: input.expiresAt ?? new Date(Date.now() + 60_000).toISOString(),
  });
  await db.run(`
    INSERT INTO jobs (id, user_id, type, status, payload, created_at, updated_at)
    VALUES ($1, $2, 'dispatch_runner', 'running', $3, $4, $5)
  `, [id, input.userId ?? 'u1', payload, now, now]);
  const job = await getJob(db, id);
  assert.ok(job);
  return job;
}

async function seedRemediation(db: Database): Promise<{ investigationId: string; remediationId: string }> {
  const investigation = await beginInvestigation(db, { driftId: 'd1', repoId: 'r1', userId: 'u1' });
  const remediation = await beginRemediation(db, {
    driftId: 'd1',
    investigationId: investigation.id,
    repoId: 'r1',
    userId: 'u1',
    agentCmd: 'agent-test',
    runMeta: '{"mode":"runner","keep":true}',
  });
  return { investigationId: investigation.id, remediationId: remediation.id };
}

function instrumentPrepare(db: Database, onSql: (sql: string) => void, failWhen?: (sql: string) => boolean): () => void {
  return instrumentDatabase(db, { onSql, failWhen });
}

test('investigation persistence helpers are async, owned, idempotent, and propagate write failures', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const first = await beginInvestigation(db, {
      driftId: 'd1',
      repoId: 'r1',
      userId: 'u1',
      startedAt: '2026-01-01T00:00:00.000Z',
    });
    assert.match(first.id, /^inv_/);
    assert.equal(first.createdAt, '2026-01-01T00:00:00.000Z');
    let investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.status, 'running');
    assert.equal(investigation.started_at, '2026-01-01T00:00:00.000Z');
    assert.equal(await getInvestigationForDriftForUser(db, 'd1', 'u2'), null);
    assert.equal((await getInvestigationForDriftForUser(db, 'd1', 'u1'))?.id, first.id);

    await finishInvestigation(db, first.id, completionInput());
    investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.status, 'succeeded');
    assert.equal(investigation.classification, 'affected');
    assert.equal(investigation.confidence, 'high');
    assert.equal(investigation.summary, 'affected call site');
    assert.equal(investigation.impacted_files, '["src/a.ts"]');
    assert.equal(investigation.decision, '{"classification":"affected"}');
    assert.equal(investigation.packet_path, '/tmp/packet.json');
    assert.equal(investigation.log_path, '/tmp/agent.log');
    assert.deepEqual(JSON.parse(String(investigation.run_meta)), { agent: 'test' });
    assert.equal(investigation.verified_locations, '["src/a.ts"]');
    assert.equal(investigation.error, null);
    assert.equal(investigation.finished_at, '2026-01-01T00:05:00.000Z');

    // Re-running reuses the row and resets prior result fields.
    const rerun = await beginInvestigation(db, {
      driftId: 'd1',
      repoId: 'r1',
      userId: 'u1',
      startedAt: '2026-01-02T00:00:00.000Z',
    });
    assert.equal(rerun.id, first.id);
    assert.equal(rerun.createdAt, first.createdAt);
    investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.status, 'running');
    assert.equal(investigation.started_at, '2026-01-02T00:00:00.000Z');
    assert.equal(investigation.finished_at, null);
    assert.equal(investigation.classification, null);
    assert.equal(investigation.confidence, null);
    assert.equal(investigation.summary, null);
    assert.equal(investigation.decision, null);
    assert.equal(investigation.impacted_files, '[]');
    assert.equal(investigation.verified_locations, '[]');

    await markInvestigationFailed(db, 'd1', 'agent failed', '2026-01-03T00:00:00.000Z');
    investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.status, 'failed');
    assert.equal(investigation.error, 'agent failed');
    assert.equal(investigation.finished_at, '2026-01-03T00:00:00.000Z');
    // Failed is terminal here: a later failure marker must not overwrite it.
    await markInvestigationFailed(db, 'd1', 'second failure', '2026-01-04T00:00:00.000Z');
    investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.error, 'agent failed');
    assert.equal(investigation.finished_at, '2026-01-03T00:00:00.000Z');

    await beginInvestigation(db, { driftId: 'd1', repoId: 'r1', userId: 'u1' });
    let restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('UPDATE investigations SET status = $1, classification'));
    try {
      await assert.rejects(
        finishInvestigation(db, first.id, { ...completionInput(), status: 'needs_review', summary: 'new summary' }),
        /injected persistence failure/,
      );
    } finally {
      restore();
    }
    investigation = await getInvestigationForDrift(db, 'd1');
    assert.ok(investigation);
    assert.equal(investigation.status, 'running');
    assert.equal(investigation.summary, null);
    assert.equal(investigation.classification, null);

    restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('UPDATE investigations SET status = \'failed\''));
    try {
      await assert.rejects(markInvestigationFailed(db, 'd1', 'boom'), /injected persistence failure/);
    } finally {
      restore();
    }
    assert.equal((await getInvestigationForDrift(db, 'd1'))?.status, 'running');
  } finally {
    await db.close();
  }
});

test('remediation persistence helpers preserve lifecycle transitions, ownership, retry reset, and failures', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const { investigationId, remediationId } = await seedRemediation(db);
    let remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.ok(remediation);
    assert.equal(remediation.status, 'running');
    assert.equal(remediation.drift_id, 'd1');
    assert.equal(remediation.investigation_id, investigationId);
    assert.equal(remediation.agent_cmd, 'agent-test');
    assert.deepEqual(JSON.parse(String(remediation.run_meta)), { mode: 'runner', keep: true });
    assert.equal(await getRemediationByIdForUser(db, remediationId, 'u2'), null);
    assert.equal(await getRemediationIdForDriftForUser(db, 'd1', 'u2'), null);
    assert.equal(await getRemediationIdForDriftForUser(db, 'd1', 'u1'), remediationId);
    assert.equal((await getRemediationForDrift(db, 'd1'))?.id, remediationId);

    await setRemediationRunContext(db, remediationId, 'agent-v2', '{"context":2}');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.agent_cmd, 'agent-v2');
    assert.deepEqual(JSON.parse(String(remediation?.run_meta)), { context: 2 });

    await completeRemediation(db, remediationId, {
      status: 'proven',
      report: '{"proven":true}',
      diff: 'diff --git a/src/a.ts b/src/a.ts',
      changedFiles: '["src/a.ts"]',
      runMeta: '{"finished":true}',
      finishedAt: '2026-01-01T00:05:00.000Z',
    });
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.ok(remediation);
    assert.equal(remediation.status, 'proven');
    assert.equal(remediation.report, '{"proven":true}');
    assert.equal(remediation.diff, 'diff --git a/src/a.ts b/src/a.ts');
    assert.equal(remediation.changed_files, '["src/a.ts"]');
    assert.deepEqual(JSON.parse(String(remediation.run_meta)), { finished: true });
    assert.equal(remediation.finished_at, '2026-01-01T00:05:00.000Z');
    const createdAt = remediation.created_at;

    // Retrying remediation reuses the row and clears the prior attempt.
    const retried = await beginRemediation(db, {
      driftId: 'd1',
      investigationId,
      repoId: 'r1',
      userId: 'u1',
      startedAt: '2026-01-02T00:00:00.000Z',
      agentCmd: 'agent-v3',
      runMeta: '{"retry":true}',
    });
    assert.equal(retried.created, false);
    assert.equal(retried.id, remediationId);
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.ok(remediation);
    assert.equal(remediation.created_at, createdAt);
    assert.equal(remediation.status, 'running');
    assert.equal(remediation.started_at, '2026-01-02T00:00:00.000Z');
    assert.equal(remediation.finished_at, null);
    assert.equal(remediation.report, null);
    assert.equal(remediation.diff, null);
    assert.equal(remediation.changed_files, '[]');
    assert.equal(remediation.error, null);
    assert.equal(remediation.agent_cmd, 'agent-v3');
    assert.deepEqual(JSON.parse(String(remediation.run_meta)), { retry: true });

    await markRemediationVerifying(db, remediationId, '{"phase":"verify"}');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'verifying');
    assert.deepEqual(JSON.parse(String(remediation?.run_meta)), { phase: 'verify' });
    await markRemediationFailed(db, 'd1', 'verification interrupted', '2026-01-03T00:00:00.000Z');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'failed');
    assert.equal(remediation?.error, 'verification interrupted');
    assert.equal(remediation?.finished_at, '2026-01-03T00:00:00.000Z');

    await beginRemediation(db, { driftId: 'd1', investigationId, repoId: 'r1', userId: 'u1' });
    await markRemediationNotProven(db, remediationId, 'proof failed');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'not_proven');
    assert.equal(remediation?.error, 'proof failed');
    await markRemediationFailed(db, 'd1', 'must not overwrite terminal state');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'not_proven');
    assert.equal(remediation?.error, 'proof failed');

    await beginRemediation(db, { driftId: 'd1', investigationId, repoId: 'r1', userId: 'u1' });
    await failRemediation(db, remediationId, 'agent crashed', '{"crash":true}', '2026-01-04T00:00:00.000Z');
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'failed');
    assert.equal(remediation?.error, 'agent crashed');
    assert.deepEqual(JSON.parse(String(remediation?.run_meta)), { crash: true });
    assert.equal(remediation?.finished_at, '2026-01-04T00:00:00.000Z');

    const restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('UPDATE remediations SET status = $1, report = $2'));
    try {
      await assert.rejects(
        completeRemediation(db, remediationId, {
          status: 'proven',
          report: '{"proven":true}',
          diff: 'patch',
          changedFiles: '["src/a.ts"]',
          runMeta: '{}',
          finishedAt: '2026-01-05T00:00:00.000Z',
        }),
        /injected persistence failure/,
      );
    } finally {
      restore();
    }
    remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.equal(remediation?.status, 'failed');
    assert.equal(remediation?.report, null);
    assert.equal(remediation?.finished_at, '2026-01-04T00:00:00.000Z');

    const failed = await beginRemediation(db, {
      driftId: 'd1',
      investigationId,
      repoId: 'r1',
      userId: 'u1',
    });
    assert.equal(failed.created, false);
    assert.equal(failed.id, remediationId);
  } finally {
    await db.close();
  }
});

test('remediation event helpers are async, ordered, and surface write failures', async () => {
  const db = await openTestDatabase();
  try {
    const schemaRow = await db.get("SELECT to_regclass('public.remediation_events') AS name");
    assert.ok(schemaRow?.name, 'openDatabase initializes remediation_events');
    await seedCore(db);
    const investigation = await beginInvestigation(db, { driftId: 'd1', repoId: 'r1', userId: 'u1' });
    const remediation = await beginRemediation(db, {
      driftId: 'd1',
      investigationId: investigation.id,
      repoId: 'r1',
      userId: 'u1',
    });
    const remediationId = remediation.id;
    const first = appendRemediationEvent(db, {
      remediationId, runId: 'run_1', seq: 1, eventType: 'run.started',
      actor: 'inifore', status: 'running', metadata: { command: 'agent --key sk-secret-value' },
    });
    assert.ok(first instanceof Promise);
    await first;
    await appendRemediationEvent(db, {
      remediationId, runId: 'run_1', seq: 2, eventType: 'run.finished',
      actor: 'inifore', status: 'proven', filePaths: ['src/a.ts'], metadata: { proven: true },
    });
    const events = await listRemediationEvents(db, remediationId);
    assert.deepEqual(events.map((event) => event.event_type), ['run.started', 'run.finished']);
    assert.deepEqual(events.map((event) => event.seq), [1, 2]);
    assert.equal(events[1]?.actor, 'inifore');

    const restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('INSERT INTO remediation_events'));
    try {
      await assert.rejects(
        appendRemediationEvent(db, {
          remediationId, runId: 'run_1', seq: 3, eventType: 'run.failed', actor: 'agent',
        }),
        /injected persistence failure/,
      );
    } finally {
      restore();
    }
    assert.equal((await listRemediationEvents(db, remediationId)).length, 2);
  } finally {
    await db.close();
  }
});

test('pull request persistence helpers preserve creation idempotency, state updates, ownership, and scoping', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const { remediationId } = await seedRemediation(db);
    const prId = await beginPullRequestCreation(db, {
      remediationId,
      repoId: 'r1',
      userId: 'u1',
      branch: 'fix/one',
      title: 'Fix one',
      now: '2026-01-01T00:00:00.000Z',
    });
    assert.match(prId, /^pr_/);
    let pr = await getPullRequestByRemediation(db, remediationId);
    assert.ok(pr);
    assert.equal(pr.id, prId);
    assert.equal(pr.status, 'creating');
    assert.equal(pr.branch, 'fix/one');
    assert.equal(pr.title, 'Fix one');
    assert.equal(pr.created_at, '2026-01-01T00:00:00.000Z');
    assert.equal(pr.updated_at, '2026-01-01T00:00:00.000Z');

    const samePrId = await beginPullRequestCreation(db, {
      remediationId,
      repoId: 'r1',
      userId: 'u1',
      branch: 'fix/two',
      title: 'Fix two',
      now: '2026-01-02T00:00:00.000Z',
    });
    assert.equal(samePrId, prId);
    pr = await getPullRequestByRemediation(db, remediationId);
    assert.ok(pr);
    assert.equal(pr.created_at, '2026-01-01T00:00:00.000Z');
    assert.equal(pr.updated_at, '2026-01-02T00:00:00.000Z');
    assert.equal(pr.branch, 'fix/two');
    assert.equal(pr.title, 'Fix two');
    assert.equal(pr.status, 'creating');

    await markPullRequestFailed(db, prId, 'github unavailable', '2026-01-03T00:00:00.000Z');
    pr = await getPullRequestByRemediation(db, remediationId);
    assert.equal(pr?.status, 'failed');
    assert.equal(pr?.error, 'github unavailable');
    assert.equal(pr?.updated_at, '2026-01-03T00:00:00.000Z');

    await beginPullRequestCreation(db, {
      remediationId,
      repoId: 'r1',
      userId: 'u1',
      branch: 'fix/retry',
      title: 'Fix retry',
      now: '2026-01-04T00:00:00.000Z',
    });
    pr = await getPullRequestByRemediation(db, remediationId);
    assert.equal(pr?.status, 'creating');
    assert.equal(pr?.error, null);
    assert.equal(pr?.branch, 'fix/retry');

    await markPullRequestCreated(db, prId, {
      url: 'https://github.com/o/one/pull/7',
      number: 7,
      updatedAt: '2026-01-05T00:00:00.000Z',
    });
    pr = await getPullRequestForDrift(db, 'd1');
    assert.ok(pr);
    assert.equal(pr.id, prId);
    assert.equal(pr.status, 'created');
    assert.equal(pr.url, 'https://github.com/o/one/pull/7');
    assert.equal(pr.number, 7);
    assert.equal(pr.state, 'open');
    assert.equal(await getPullRequestByIdForUser(db, prId, 'u2'), null);
    assert.equal((await getPullRequestByIdForUser(db, prId, 'u1'))?.id, prId);

    await updatePullRequestStateFromGitHub(db, prId, 'merged', 'https://github.com/o/one/pull/7', '2026-01-06T00:00:00.000Z');
    pr = await getPullRequestByRemediation(db, remediationId);
    assert.equal(pr?.state, 'merged');
    assert.equal(pr?.updated_at, '2026-01-06T00:00:00.000Z');

    const listed = await listRemediationPullRequestsForUser(db, 'u1');
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.pr.id, prId);
    assert.equal(listed[0]?.repoId, 'r1');
    assert.equal(listed[0]?.driftId, 'd1');
    assert.equal(listed[0]?.summary, 'Stripe: amount_paid changed');
    assert.equal((await listRemediationPullRequestsForUser(db, 'u2')).length, 0);

    const pulls = await pullRequestsForUser(db, 'u1');
    assert.equal(pulls.length, 1);
    assert.equal(pulls[0]?.pr.id, prId);
    assert.equal(pulls[0]?.repo.id, 'r1');
    assert.equal(pulls[0]?.driftId, 'd1');
    assert.equal(pulls[0]?.summary, 'Stripe: amount_paid changed');

    await db.run('UPDATE repos SET removed_at = $1 WHERE id = $2', [nowIso(), 'r1']);
    assert.equal((await listRemediationPullRequestsForUser(db, 'u1')).length, 0);
    assert.equal((await pullRequestsForUser(db, 'u1')).length, 0);
  } finally {
    await db.close();
  }
});

test('runner callback awaits remediation then PR persistence before returning proven outcome', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const { remediationId } = await seedRemediation(db);
    const job = await seedRunnerJob(db, { remediationId });
    const result = runnerResult(job.id, {
      prUrl: 'https://github.com/o/one/pull/42',
      branch: 'fix/runner',
      patch: 'diff --git a/src/a.ts b/src/a.ts\n+fixed\n',
      files: [{ path: 'src/a.ts', content: 'fixed' }],
    });
    const statements: string[] = [];
    const restore = instrumentPrepare(db, (sql) => { statements.push(sql); });
    let outcome;
    try {
      outcome = await applyRunnerResult(db, job, result);
    } finally {
      restore();
    }
    assert.deepEqual(outcome, { remediationId, status: 'proven', proven: true });
    const updateIndex = statements.findIndex((sql) => sql.includes('UPDATE remediations SET status = $1, report = $2'));
    const insertIndex = statements.findIndex((sql) => sql.includes('INSERT INTO pull_requests'));
    assert.ok(updateIndex >= 0, 'remediation update must be executed');
    assert.ok(insertIndex > updateIndex, 'remediation must persist before the runner PR row is recorded');

    const remediation = await getRemediationByIdForUser(db, remediationId, 'u1');
    assert.ok(remediation);
    assert.equal(remediation.status, 'proven');
    assert.equal(remediation.diff, result.patch);
    assert.equal(remediation.changed_files, '["src/a.ts"]');
    assert.equal(remediation.error, null);
    assert.ok(remediation.finished_at);
    const report = JSON.parse(String(remediation.report)) as { proven: boolean };
    assert.equal(report.proven, true);
    const meta = JSON.parse(String(remediation.run_meta)) as {
      mode?: string;
      keep?: boolean;
      finishedAt?: string;
      runner?: { jobId?: string; status?: string; branch?: string; prUrl?: string; patchDigest?: string; patchLength?: number; gates?: unknown[] };
    };
    assert.equal(meta.mode, 'runner');
    assert.equal(meta.keep, true);
    assert.equal(meta.runner?.jobId, job.id);
    assert.equal(meta.runner?.status, 'succeeded');
    assert.equal(meta.runner?.branch, 'fix/runner');
    assert.equal(meta.runner?.prUrl, result.prUrl);
    assert.match(String(meta.runner?.patchDigest), /^[0-9a-f]{64}$/);
    assert.equal(meta.runner?.patchLength, result.patch?.length);
    assert.equal(meta.runner?.gates?.length, 3);
    assert.equal(meta.finishedAt, remediation.finished_at);

    const pr = await getPullRequestByRemediation(db, remediationId);
    assert.ok(pr);
    assert.equal(pr.status, 'created');
    assert.equal(pr.url, 'https://github.com/o/one/pull/42');
    assert.equal(pr.number, 42);
    assert.equal(pr.branch, 'fix/runner');
    assert.equal(pr.title, 'DriftLock remediation');
    assert.equal(pr.state, 'open');
    assert.equal(pr.error, null);
    assert.equal(pr.repo_id, 'r1');
    assert.equal(pr.user_id, 'u1');
  } finally {
    await db.close();
  }
});

test('runner callback rejects invalid input, propagates persistence failures, and retries idempotently', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const { remediationId } = await seedRemediation(db);
    const job = await seedRunnerJob(db, { remediationId });

    await assert.rejects(
      applyRunnerResult(db, { ...job, payload: 'not-json' }, runnerResult(job.id)),
      /runner job payload is malformed/,
    );
    await assert.rejects(
      applyRunnerResult(db, job, runnerResult('job_other')),
      /callback job id does not match/,
    );
    const expiredJob = await seedRunnerJob(db, {
      jobId: 'job_expired',
      remediationId,
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    await assert.rejects(
      applyRunnerResult(db, expiredJob, runnerResult(expiredJob.id)),
      /runner job has expired/,
    );
    const otherUserJob = await seedRunnerJob(db, { jobId: 'job_other_user', userId: 'u2', remediationId });
    await assert.rejects(
      applyRunnerResult(db, otherUserJob, runnerResult(otherUserJob.id)),
      /remediation for this runner job no longer exists/,
    );

    // A success claim without report.proven is downgraded, never trusted.
    const unproven = await applyRunnerResult(db, job, runnerResult(job.id, {
      status: 'succeeded',
      report: remediationReport(false),
      prUrl: null,
    }));
    assert.deepEqual(unproven, { remediationId, status: 'not_proven', proven: false });
    assert.equal((await getRemediationByIdForUser(db, remediationId, 'u1'))?.status, 'not_proven');

    // Failure on the remediation write prevents the PR write entirely.
    await beginRemediation(db, {
      driftId: 'd1',
      investigationId: (await getInvestigationForDrift(db, 'd1'))?.id ?? '',
      repoId: 'r1',
      userId: 'u1',
      agentCmd: 'agent-test',
      runMeta: '{"mode":"runner"}',
    });
    let restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('UPDATE remediations SET status = $1, report = $2'));
    try {
      await assert.rejects(
        applyRunnerResult(db, job, runnerResult(job.id, { prUrl: 'https://github.com/o/one/pull/50' })),
        /injected persistence failure/,
      );
    } finally {
      restore();
    }
    assert.equal((await getRemediationByIdForUser(db, remediationId, 'u1'))?.status, 'running');
    assert.equal(await getPullRequestByRemediation(db, remediationId), null);

    // Failure after the remediation write rolls the whole callback transaction back; retry is safe.
    restore = instrumentPrepare(db, () => {}, (sql) => sql.includes('INSERT INTO pull_requests'));
    try {
      await assert.rejects(
        applyRunnerResult(db, job, runnerResult(job.id, { prUrl: 'https://github.com/o/one/pull/50' })),
        /injected persistence failure/,
      );
    } finally {
      restore();
    }
    assert.equal((await getRemediationByIdForUser(db, remediationId, 'u1'))?.status, 'running');
    assert.equal(await getPullRequestByRemediation(db, remediationId), null);

    const firstRetry = await applyRunnerResult(db, job, runnerResult(job.id, { prUrl: 'https://github.com/o/one/pull/50' }));
    assert.equal(firstRetry.proven, true);
    const prAfterFirstRetry = await getPullRequestByRemediation(db, remediationId);
    assert.ok(prAfterFirstRetry);
    assert.equal(prAfterFirstRetry.number, 50);

    // Replaying the callback updates the remediation again but never duplicates the PR row.
    const replay = await applyRunnerResult(db, job, runnerResult(job.id, { prUrl: 'https://github.com/o/one/pull/51' }));
    assert.equal(replay.proven, true);
    const prs = await db.all('SELECT * FROM pull_requests WHERE remediation_id = $1', [remediationId]);
    assert.equal(prs.length, 1);
    assert.equal(String(prs[0]?.id), prAfterFirstRetry.id);
    assert.equal(Number(prs[0]?.number), 50);
  } finally {
    await db.close();
  }
});

test('query helpers are async and return scoped drift detail, lists, and pull requests', async () => {
  const db = await openTestDatabase();
  await seedCore(db);
  try {
    const investigation = await beginInvestigation(db, { driftId: 'd1', repoId: 'r1', userId: 'u1' });
    await finishInvestigation(db, investigation.id, completionInput());
    const remediation = await beginRemediation(db, {
      driftId: 'd1',
      investigationId: investigation.id,
      repoId: 'r1',
      userId: 'u1',
      agentCmd: 'agent-test',
      runMeta: '{"mode":"runner"}',
    });
    await completeRemediation(db, remediation.id, {
      status: 'proven',
      report: '{"proven":true}',
      diff: 'patch',
      changedFiles: '["src/a.ts"]',
      runMeta: '{"finished":true}',
      finishedAt: '2026-01-01T00:05:00.000Z',
    });
    const prId = await beginPullRequestCreation(db, {
      remediationId: remediation.id,
      repoId: 'r1',
      userId: 'u1',
      branch: 'fix/a',
      title: 'Fix a',
    });
    await markPullRequestCreated(db, prId, { url: 'https://github.com/o/one/pull/9', number: 9, updatedAt: nowIso() });

    // Give the other account its own investigation/remediation/PR for scope checks.
    const otherInvestigation = await beginInvestigation(db, { driftId: 'd2', repoId: 'r2', userId: 'u2' });
    await finishInvestigation(db, otherInvestigation.id, completionInput());
    const otherRemediation = await beginRemediation(db, {
      driftId: 'd2',
      investigationId: otherInvestigation.id,
      repoId: 'r2',
      userId: 'u2',
      agentCmd: 'agent-other',
      runMeta: '{"mode":"runner"}',
    });
    await completeRemediation(db, otherRemediation.id, {
      status: 'proven',
      report: '{"proven":true}',
      diff: 'other patch',
      changedFiles: '["src/b.ts"]',
      runMeta: '{"finished":true}',
      finishedAt: '2026-01-01T00:05:00.000Z',
    });
    const otherPrId = await beginPullRequestCreation(db, {
      remediationId: otherRemediation.id,
      repoId: 'r2',
      userId: 'u2',
      branch: 'fix/b',
      title: 'Fix b',
    });
    await markPullRequestCreated(db, otherPrId, { url: 'https://github.com/o/two/pull/10', number: 10, updatedAt: nowIso() });

    const listPromise = listDrift(db, 'u1', {});
    assert.ok(listPromise instanceof Promise);
    const list = await listPromise;
    assert.deepEqual(list.map((item) => item.drift.id), ['d1']);
    assert.equal(list[0]?.investigationStatus, 'succeeded');
    assert.equal(list[0]?.classification, 'affected');
    assert.equal(list[0]?.remediationStatus, 'proven');
    assert.equal(list[0]?.hasPr, true);
    assert.deepEqual((await listDrift(db, 'u1', { filter: 'proven' })).map((item) => item.drift.id), ['d1']);
    assert.deepEqual((await listDrift(db, 'u1', { filter: 'not_affected' })).length, 0);
    assert.deepEqual((await listDrift(db, 'u2', {})).map((item) => item.drift.id), ['d2']);

    const detailPromise = getDriftDetail(db, 'u1', 'd1');
    assert.ok(detailPromise instanceof Promise);
    const detail = await detailPromise;
    assert.ok(detail);
    assert.equal(detail.item.drift.id, 'd1');
    assert.equal(detail.investigation?.id, investigation.id);
    assert.equal(detail.remediation?.id, remediation.id);
    assert.equal(detail.remediation?.agent_cmd, 'agent-test');
    assert.deepEqual(JSON.parse(String(detail.remediation?.run_meta)), { finished: true });
    assert.equal(detail.pullRequest?.id, prId);
    assert.equal(await getDriftDetail(db, 'u2', 'd1'), null);
    assert.equal(await getDriftForUser(db, 'u2', 'd1'), null);
    assert.equal((await getDriftForUser(db, 'u1', 'd1'))?.id, 'd1');

    const pullsPromise = pullRequestsForUser(db, 'u1');
    assert.ok(pullsPromise instanceof Promise);
    const pulls = await pullsPromise;
    assert.equal(pulls.length, 1);
    assert.equal(pulls[0]?.pr.id, prId);
    assert.equal(pulls[0]?.repo.id, 'r1');
    assert.equal(pulls[0]?.driftId, 'd1');
    assert.equal(pulls[0]?.summary, 'Stripe: amount_paid changed');
    assert.equal((await pullRequestsForUser(db, 'u2')).length, 1);
  } finally {
    await db.close();
  }
});
