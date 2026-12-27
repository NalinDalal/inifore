import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/web/app.ts';
import { loadConfig, type WebConfig } from '../src/web/config.ts';
import { openDatabase } from '../src/web/db.ts';
import { startWorker, type Worker } from '../src/web/jobs.ts';
import { createHandlers } from '../src/web/worker.ts';
import { git, isGitRepo } from '../src/web/workspaces.ts';
import { SESSION_COOKIE } from '../src/web/auth.ts';
import {
  buildRepositoryDispatch,
  buildRunnerJob,
  sendRunnerCallback,
} from '../src/runner/dispatch.ts';
import {
  RUNNER_JOB_HEADER,
  RUNNER_SIGNATURE_HEADER,
  deriveJobToken,
  isExpired,
  parseRunnerJob,
  parseRunnerResult,
  signWithToken,
  verifyWithToken,
} from '../src/runner/protocol.ts';
import type { RunnerJob, RunnerResult } from '../src/runner/protocol.ts';
import { runJobAndNotify } from '../src/runner/runJob.ts';
import type { RunJobAndNotifyOutcome } from '../src/runner/runJob.ts';

const DEMO_REPO = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'repo');
const SPECS = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'specs');
const AGENT = join(import.meta.dirname, 'fixtures', 'scripted-agent.mjs');

function sampleJob(): RunnerJob {
  return buildRunnerJob({
    jobId: 'job_sample',
    secret: 'server-secret',
    callbackUrl: 'http://127.0.0.1:4321/api/runner/callback',
    repo: { cloneUrl: null, localPath: '/tmp/repo', owner: 'acme', name: 'app', defaultBranch: 'main' },
    task: {
      agentCmd: 'node agent.mjs',
      testCmd: 'npm test',
      maxRounds: 2,
      commit: 'abc123',
      base: 'abc123',
      watch: [{ id: 'Stripe:spec', url: 'http://127.0.0.1/spec.json', kind: 'spec' }],
      baseline: '{"version":1,"sources":{}}',
      contracts: '{"contracts":[]}',
      createPr: false,
    },
  });
}

function sampleResult(jobId: string): RunnerResult {
  return {
    version: 1,
    jobId,
    status: 'succeeded',
    reason: null,
    report: {
      proven: true,
      rounds: [{ round: 1, testExit: 0, proof: null, note: 'tests passed' }],
      changedFiles: ['src/invoice.mjs'],
      integrity: { preserved: true, missingTitles: [], addedTitles: [] },
      proof: {
        proven: true,
        gates: [
          { name: 'red', passed: true, detail: 'base failed' },
          { name: 'green', passed: true, detail: 'fix passed' },
          { name: 'conformance', passed: true, detail: 'reads exist' },
        ],
      },
      unverified: [],
    },
    branch: 'driftlock/src-invoice-mjs-abc',
    patch: 'diff --git a/src/invoice.mjs b/src/invoice.mjs',
    changedFiles: ['src/invoice.mjs'],
    files: [{ path: 'src/invoice.mjs', content: 'export function formatAmount(){}' }],
    prUrl: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
  };
}

test('runner protocol: job round trip, signatures, expiry and dispatch envelope', () => {
  const job = sampleJob();
  assert.equal(job.jobToken, deriveJobToken('server-secret', 'job_sample'));
  assert.deepEqual(parseRunnerJob(job), job);

  assert.equal(parseRunnerJob({ ...job, version: 2 }), null);
  assert.equal(parseRunnerJob({ ...job, jobToken: 'short' }), null);
  assert.equal(parseRunnerJob({ ...job, task: { ...job.task, watch: [{ id: 'x', url: 'y', kind: 'bogus' }] } }), null);
  assert.equal(parseRunnerJob(null), null);

  const signature = signWithToken(job.jobToken, '{"a":1}');
  assert.equal(verifyWithToken(job.jobToken, '{"a":1}', signature), true);
  assert.equal(verifyWithToken(job.jobToken, '{"a":2}', signature), false);
  assert.equal(verifyWithToken('another-job-token', '{"a":1}', signature), false);
  assert.equal(verifyWithToken(job.jobToken, '{"a":1}', null), false);

  assert.equal(isExpired(new Date(Date.now() - 1000).toISOString()), true);
  assert.equal(isExpired(new Date(Date.now() + 60_000).toISOString()), false);

  const dispatch = buildRepositoryDispatch(job, 'http://server/api/runner/jobs/job_sample');
  assert.equal(dispatch.event_type, 'driftlock-run');
  assert.equal(dispatch.client_payload.jobId, job.jobId);
  assert.equal(dispatch.client_payload.jobToken, job.jobToken);
  assert.equal(dispatch.client_payload.jobUrl, 'http://server/api/runner/jobs/job_sample');
  assert.equal(dispatch.client_payload.callbackUrl, job.callback.url);
});

test('runner protocol: result validation rejects malformed or unproven shapes', () => {
  const result = sampleResult('job_sample');
  assert.equal(parseRunnerResult(result)?.status, 'succeeded');
  assert.equal(parseRunnerResult({ ...result, status: 'maybe' }), null);
  assert.equal(parseRunnerResult({ ...result, jobId: '' }), null);
  assert.equal(parseRunnerResult({ ...result, report: { ...result.report, proven: 'yes' } }), null);
  assert.equal(parseRunnerResult({ ...result, report: { ...result.report, integrity: { preserved: 'yes' } } }), null);
});

interface RunnerPool {
  url: string;
  jobs: RunnerJob[];
  completed: () => Promise<RunJobAndNotifyOutcome>;
  close: () => Promise<void>;
}

async function startRunnerPool(workdir: string): Promise<RunnerPool> {
  const jobs: RunnerJob[] = [];
  let resolveCompleted!: (outcome: RunJobAndNotifyOutcome) => void;
  let rejectCompleted!: (error: unknown) => void;
  const completed = new Promise<RunJobAndNotifyOutcome>((resolve, reject) => {
    resolveCompleted = resolve;
    rejectCompleted = reject;
  });
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let parsed: unknown = null;
      try { parsed = JSON.parse(body); } catch { parsed = null; }
      const job = parseRunnerJob(parsed);
      if (!job) { res.statusCode = 400; res.end('invalid job'); return; }
      const signature = req.headers[RUNNER_SIGNATURE_HEADER];
      if (!verifyWithToken(job.jobToken, body, typeof signature === 'string' ? signature : null)) {
        res.statusCode = 401; res.end('bad signature'); return;
      }
      const headerJob = req.headers[RUNNER_JOB_HEADER];
      if (typeof headerJob !== 'string' || headerJob !== job.jobId) {
        res.statusCode = 400; res.end('bad job header'); return;
      }
      jobs.push(job);
      res.statusCode = 202;
      res.end(JSON.stringify({ accepted: true }));
      // Simulated ephemeral runner: execute off-request so dispatch returns immediately.
      void runJobAndNotify({ job, workdir })
        .then((outcome) => resolveCompleted(outcome))
        .catch((error: unknown) => rejectCompleted(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no runner port');
  return {
    url: `http://127.0.0.1:${address.port}/jobs`,
    jobs,
    completed: () => completed,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface Harness {
  base: string;
  db: ReturnType<typeof openDatabase>;
  config: WebConfig;
  worker: Worker;
  repo: string;
  pool: RunnerPool;
  specUrl: string;
  pullSpec: (which: 'old' | 'new') => Promise<void>;
  stop: () => Promise<void>;
}

async function listenEphemeral(handler: (req: never, res: never) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(handler as never);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return { server, port: address.port };
}

async function startHarness(): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'driftlock-runner-'));
  const dataDir = join(root, 'data');
  const repo = join(root, 'checkout');
  const runnerWorkdir = join(root, 'runner');
  await cp(DEMO_REPO, repo, { recursive: true });
  await git(repo, ['init', '-q']);
  await git(repo, ['add', '-A']);
  await git(repo, ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'initial']);
  assert.equal(await isGitRepo(repo), true);

  let spec = await readFile(join(SPECS, 'old.json'), 'utf8');
  const specServer = createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] !== '/spec.json') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(spec);
  });
  await new Promise<void>((resolve) => specServer.listen(0, '127.0.0.1', resolve));
  const specAddress = specServer.address();
  if (!specAddress || typeof specAddress === 'string') throw new Error('no spec port');
  const specUrl = `http://127.0.0.1:${specAddress.port}/spec.json`;

  const pool = await startRunnerPool(runnerWorkdir);

  const probe = await listenEphemeral(() => undefined);
  const port = probe.port;
  await new Promise<void>((resolve) => probe.server.close(() => resolve()));
  const config = loadConfig({
    PORT: String(port),
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: 'runner-e2e-secret',
    DRIFTLOCK_DATA_DIR: dataDir,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
    DRIFTLOCK_BOOTSTRAP_TOKEN: 'runner-token',
    DRIFTLOCK_AGENT_CMD: `node ${AGENT}`,
    DRIFTLOCK_TEST_CMD: 'node --test test/',
    DRIFTLOCK_RUNNER_URL: pool.url,
  });
  const db = openDatabase(':memory:');
  const worker = startWorker(db, {
    handlers: createHandlers({ db, config }),
    timeoutMs: 120_000,
    pollMs: 60_000,
  });
  const app = createServer(createApp({ db, config }));
  await new Promise<void>((resolve, reject) => {
    app.once('error', reject);
    app.listen(port, '127.0.0.1', resolve);
  });

  return {
    base: `http://127.0.0.1:${port}`,
    db,
    config,
    worker,
    repo,
    pool,
    specUrl,
    async pullSpec(which) {
      spec = await readFile(join(SPECS, `${which}.json`), 'utf8');
    },
    async stop() {
      await worker.stop();
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await new Promise<void>((resolve) => specServer.close(() => resolve()));
      await pool.close();
      db.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function signIn(base: string): Promise<{ cookie: string; csrf: string }> {
  const response = await fetch(`${base}/auth/bootstrap?token=runner-token`, { redirect: 'manual' });
  assert.equal(response.status, 303);
  const setCookie = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`));
  assert.ok(setCookie);
  const cookie = setCookie.split(';')[0] ?? '';
  const page = await fetch(`${base}/`, { headers: { cookie } });
  const html = await page.text();
  const csrf = /name="csrf-token" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csrf, 'the shell must expose the CSRF token for forms');
  return { cookie, csrf };
}

async function post(
  harness: Harness,
  auth: { cookie: string; csrf: string },
  path: string,
  fields: Record<string, string>,
): Promise<Response> {
  return fetch(`${harness.base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: auth.cookie,
      origin: harness.base,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ _csrf: auth.csrf, ...fields }).toString(),
  });
}

async function drain(worker: Worker): Promise<void> {
  let ran = 0;
  while (await worker.tick()) {
    ran += 1;
    if (ran > 10) throw new Error('job loop did not settle');
  }
}

test('runner simulation: server dispatches a job, the runner proves it, and the signed callback updates state', { timeout: 180_000 }, async (t) => {
  const harness = await startHarness();
  t.after(async () => { await harness.stop(); });

  const auth = await signIn(harness.base);
  const repoResponse = await post(harness, auth, '/repos/local', { path: harness.repo, name: 'stripe-demo' });
  assert.equal(repoResponse.status, 303);
  const repoRow = harness.db.prepare("SELECT * FROM repos WHERE full_name = 'stripe-demo'").get();
  assert.ok(repoRow);
  const repoId = String(repoRow.id);

  const sourceResponse = await post(harness, auth, `/repos/${repoId}/sources`, {
    url: harness.specUrl,
    provider: 'Stripe',
    kind: 'spec',
    label: 'sandbox',
  });
  assert.equal(sourceResponse.status, 303);

  await post(harness, auth, `/repos/${repoId}/sync`, {});
  await drain(harness.worker);
  assert.equal(harness.db.prepare('SELECT COUNT(*) AS n FROM drift_events').get()?.n, 0);

  await harness.pullSpec('new');
  await post(harness, auth, `/repos/${repoId}/sync`, {});
  await drain(harness.worker);
  const drift = harness.db.prepare('SELECT * FROM drift_events').get();
  assert.ok(drift, 'a real spec swap must create a drift event');
  const driftId = String(drift.id);

  await post(harness, auth, `/changes/${driftId}/investigate`, {});
  await drain(harness.worker);
  const investigation = harness.db.prepare('SELECT * FROM investigations WHERE drift_id = ?').get(driftId);
  assert.ok(investigation);
  assert.equal(investigation.classification, 'affected');

  // Runner mode replaces server-side remediation with an ephemeral runner job.
  const remediate = await post(harness, auth, `/changes/${driftId}/remediate`, {});
  assert.equal(remediate.status, 303);
  const notice = decodeURIComponent(remediate.headers.get('location') ?? '');
  assert.match(notice, /ephemeral runner/i);
  await drain(harness.worker);
  assert.equal(harness.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'remediate'").get()?.n, 0);
  assert.equal(harness.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'dispatch_runner'").get()?.n, 1);
  assert.equal(harness.pool.jobs.length, 1);

  const outcome = await harness.pool.completed();
  assert.equal(outcome.callback?.ok, true);
  assert.equal(outcome.callback?.status, 200);
  assert.equal(outcome.result.status, 'succeeded');
  assert.equal(outcome.result.report?.proven, true);

  const remediation = harness.db.prepare('SELECT * FROM remediations WHERE drift_id = ?').get(driftId);
  assert.ok(remediation);
  assert.equal(remediation.status, 'proven', String(remediation.error ?? ''));
  const report = JSON.parse(String(remediation.report)) as {
    proven: boolean;
    proof: { gates: Array<{ name: string; passed: boolean }> } | null;
  };
  assert.equal(report.proven, true);
  assert.deepEqual(report.proof?.gates.map((gate) => [gate.name, gate.passed]), [
    ['red', true],
    ['green', true],
    ['conformance', true],
  ]);
  const patch = String(remediation.diff ?? '');
  assert.match(patch, /src\/invoice\.mjs/);
  assert.match(patch, /test\/invoice-object\.test\.mjs/);
  const changed = JSON.parse(String(remediation.changed_files)) as string[];
  assert.ok(changed.includes('src/invoice.mjs'));
  assert.ok(changed.includes('test/invoice-object.test.mjs'));
  const runMeta = JSON.parse(String(remediation.run_meta)) as {
    mode?: string;
    runner?: { jobId?: string; status?: string; branch?: string | null };
  };
  assert.equal(runMeta.mode, 'runner');
  assert.equal(runMeta.runner?.status, 'succeeded');
  assert.ok(runMeta.runner?.jobId);
  assert.match(String(runMeta.runner?.branch ?? ''), /^driftlock\//);

  // The server-side dispatch job succeeded and the runner job is fetchable only with its token.
  const dispatchJob = harness.db.prepare("SELECT * FROM jobs WHERE type = 'dispatch_runner'").get();
  assert.ok(dispatchJob);
  assert.equal(dispatchJob.status, 'succeeded');
  const jobId = String(dispatchJob.id);

  const denied = await fetch(`${harness.base}/api/runner/jobs/${jobId}`);
  assert.equal(denied.status, 401);
  const fetched = await fetch(`${harness.base}/api/runner/jobs/${jobId}`, {
    headers: { authorization: `Bearer ${deriveJobToken(harness.config.secret, jobId)}` },
  });
  assert.equal(fetched.status, 200);
  const fetchedJob = parseRunnerJob(await fetched.json());
  assert.equal(fetchedJob?.jobId, jobId);

  // Callback authentication: unknown jobs, forged signatures and tampered bodies are refused.
  const unknown = await fetch(`${harness.base}/api/runner/callback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [RUNNER_JOB_HEADER]: 'job_nope' },
    body: JSON.stringify(sampleResult('job_nope')),
  });
  assert.equal(unknown.status, 404);

  const body = JSON.stringify(sampleResult(jobId));
  const forged = await fetch(`${harness.base}/api/runner/callback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [RUNNER_JOB_HEADER]: jobId,
      [RUNNER_SIGNATURE_HEADER]: signWithToken('wrong-token', body),
    },
    body,
  });
  assert.equal(forged.status, 401);

  // A validly signed result that claims success without a proven report is downgraded.
  const downgraded = sampleResult(jobId);
  const downgradedReport = downgraded.report;
  assert.ok(downgradedReport);
  downgraded.report = { ...downgradedReport, proven: false };
  const downgradeCallback = await sendRunnerCallback({
    url: `${harness.base}/api/runner/callback`,
    jobToken: deriveJobToken(harness.config.secret, jobId),
    jobId,
    result: downgraded,
  });
  assert.equal(downgradeCallback.status, 200);
  const afterDowngrade = harness.db.prepare('SELECT status FROM remediations WHERE drift_id = ?').get(driftId);
  assert.equal(afterDowngrade?.status, 'not_proven');
});
