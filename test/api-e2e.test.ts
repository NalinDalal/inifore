import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig, type WebConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { startWorker, type Worker } from '../be/src/backend/jobs.ts';
import { createHandlers } from '../be/src/backend/worker.ts';
import { git, isGitRepo } from '../be/src/backend/workspaces.ts';
import { createSession, csrfFor, ensureLocalUser, SESSION_COOKIE } from '../be/src/backend/auth.ts';
import { openTestDatabase } from './helpers/postgres.ts';

const DEMO_REPO = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'repo');
const SPECS = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'specs');
const AGENT = join(import.meta.dirname, 'fixtures', 'scripted-agent.mjs');

interface Harness {
  base: string;
  db: Database;
  config: WebConfig;
  worker: Worker;
  repo: string;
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
  const root = await mkdtemp(join(tmpdir(), 'inifore-e2e-'));
  const dataDir = join(root, 'data');
  const repo = join(root, 'checkout');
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

  const probe = await listenEphemeral(() => undefined);
  const port = probe.port;
  await new Promise<void>((resolve) => probe.server.close(() => resolve()));
  const config = loadConfig({
    PORT: String(port),
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: 'e2e-secret',
    DRIFTLOCK_DATA_DIR: dataDir,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
    DRIFTLOCK_BOOTSTRAP_TOKEN: 'e2e-token',
    DRIFTLOCK_AGENT_CMD: `node ${AGENT}`,
    DRIFTLOCK_TEST_CMD: 'node --test test/',
  });
  const db = await openTestDatabase();
  const worker = startWorker(db, {
    handlers: createHandlers({ db, config }),
    timeoutMs: 120_000,
    pollMs: 60_000,
  });
  const app = createServer(createBackendHandler({ db, config }));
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
    specUrl,
    async pullSpec(which) {
      spec = await readFile(join(SPECS, `${which}.json`), 'utf8');
    },
    async stop() {
      await worker.stop();
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await new Promise<void>((resolve) => specServer.close(() => resolve()));
      await db.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function signIn(db: Harness['db'], config: Harness['config']): Promise<{ cookie: string; csrf: string }> {
  const user = await ensureLocalUser(db);
  const session = await createSession(db, user.id);
  return {
    cookie: `${SESSION_COOKIE}=${session.token}`,
    csrf: csrfFor(config.secret, session.session.id),
  };
}

async function post(
  harness: Harness,
  auth: { cookie: string; csrf: string },
  path: string,
  fields: Record<string, string>,
): Promise<Response> {
  const apiPath = path.startsWith('/api/') ? path : '/api/v1' + path;
  return fetch(`${harness.base}${apiPath}`, {
    method: 'POST',
    headers: {
      cookie: auth.cookie,
      origin: harness.base,
      'content-type': 'application/json',
      'x-csrf-token': auth.csrf,
    },
    body: JSON.stringify(fields),
  });
}

async function drain(worker: Worker): Promise<void> {
  let ran = 0;
  while (await worker.tick()) {
    ran += 1;
    if (ran > 10) throw new Error('job loop did not settle');
  }
}

async function jobStatus(db: Harness['db'], type: string): Promise<Array<Record<string, unknown>>> {
  return (await db.all('SELECT * FROM jobs WHERE type = $1 ORDER BY created_at', [type]))
    .map((row) => ({ ...row }));
}

test('acceptance: detect, investigate, prove, and refuse a local PR', { timeout: 180_000 }, async (t) => {
  const harness = await startHarness();
  t.after(async () => { await harness.stop(); });

  const auth = await signIn(harness.db, harness.config);

  const repoResponse = await post(harness, auth, '/repos/local', { path: harness.repo, name: 'stripe-demo' });
  assert.equal(repoResponse.status, 201);
  const repoRow = await harness.db.get('SELECT * FROM repos WHERE full_name = $1', ['stripe-demo']);
  assert.ok(repoRow);
  const repoId = String(repoRow.id);

  const settingsResponse = await post(harness, auth, `/repos/${repoId}/settings`, {
    test_cmd: 'node --test test/',
    agent_cmd: '',
    agent_provider: 'opencode',
    agent_model: 'test-model',
    agent_timeout_ms: '90000',
    max_rounds: '3',
    provider_override: '',
  });
  assert.equal(settingsResponse.status, 200);
  const savedSettings = await harness.db.get('SELECT test_cmd, agent_provider, agent_model, agent_timeout_ms, max_rounds, provider_override FROM repos WHERE id = $1', [repoId]);
  assert.ok(savedSettings);
  assert.equal(savedSettings.test_cmd, 'node --test test/');
  assert.equal(savedSettings.agent_provider, 'opencode');
  assert.equal(savedSettings.agent_model, 'test-model');
  assert.equal(savedSettings.agent_timeout_ms, 90000);
  assert.equal(savedSettings.max_rounds, 3);
  assert.equal(savedSettings.provider_override, null);

  const sourceResponse = await post(harness, auth, `/repos/${repoId}/sources`, {
    url: harness.specUrl,
    provider: 'Stripe',
    kind: 'spec',
    label: 'sandbox',
  });
  assert.equal(sourceResponse.status, 201);
  const sourceRow = await harness.db.get('SELECT * FROM repo_sources WHERE repo_id = $1', [repoId]);
  assert.ok(sourceRow);
  assert.equal(sourceRow.url, harness.specUrl);

  const syncResponse = await post(harness, auth, `/repos/${repoId}/sync`, {});
  assert.equal(syncResponse.status, 202);
  await drain(harness.worker);
  const baselineJob = (await jobStatus(harness.db, 'sync_repo'))[0];
  assert.equal(baselineJob?.status, 'succeeded');
  assert.equal(Number((await harness.db.get('SELECT COUNT(*) AS n FROM drift_events'))?.n), 0);

  await harness.pullSpec('new');
  const secondSync = await post(harness, auth, `/repos/${repoId}/sync`, {});
  assert.equal(secondSync.status, 202);
  await drain(harness.worker);

  const drift = await harness.db.get('SELECT * FROM drift_events');
  assert.ok(drift, 'a real spec swap must create a drift event');
  const driftId = String(drift.id);
  assert.equal(drift.severity, 'breaking');
  const impacts = JSON.parse(String(drift.impacts)) as Array<{ contract: { file: string; line: number }; field: { path: string } }>;
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0]?.contract.file, 'src/invoice.mjs');
  assert.ok((impacts[0]?.field.path ?? '').includes('amount_paid'));

  const detailRes = await fetch(`${harness.base}/api/v1/changes/${driftId}`, { headers: { cookie: auth.cookie } });
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.deterministic.impacts[0].file, 'src/invoice.mjs');
  assert.ok(detail.deterministic.impacts[0].line > 0);
  assert.equal(detail.ai.investigation, null);

  const investigate = await post(harness, auth, `/changes/${driftId}/investigate`, {});
  assert.equal(investigate.status, 202);
  await drain(harness.worker);
  const investigation = await harness.db.get('SELECT * FROM investigations WHERE drift_id = $1', [driftId]);
  assert.ok(investigation);
  assert.equal(investigation.status, 'succeeded');
  assert.equal(investigation.classification, 'affected');
  const verified = JSON.parse(String(investigation.verified_locations)) as Array<{ verified: boolean; path: string }>;
  assert.ok(verified.some((location) => location.verified && location.path === 'src/invoice.mjs'));

  const remediate = await post(harness, auth, `/changes/${driftId}/remediate`, {});
  assert.equal(remediate.status, 202);
  await drain(harness.worker);
  const remediation = await harness.db.get('SELECT * FROM remediations WHERE drift_id = $1', [driftId]);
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
  assert.equal(Number((await harness.db.get('SELECT COUNT(*) AS n FROM pull_requests'))?.n), 0);

  const afterRes = await fetch(`${harness.base}/api/v1/changes/${driftId}`, { headers: { cookie: auth.cookie } });
  assert.equal(afterRes.status, 200);
  const after = await afterRes.json();
  assert.equal(after.remediation.status, 'proven');
  assert.deepEqual(after.remediation.gates.map((g: { name: string; passed: boolean }) => [g.name, g.passed]), [
    ['red', true],
    ['green', true],
    ['conformance', true],
  ]);
  assert.equal(after.repo.source, 'local');

  for (const path of ['/api/v1/dashboard', '/api/v1/changes', '/api/v1/changes?filter=attention', '/api/v1/changes?filter=proven', '/api/v1/repos', `/api/v1/repos/${repoId}`, '/api/v1/pulls', '/api/v1/settings']) {
    const page = await fetch(`${harness.base}${path}`, { headers: { cookie: auth.cookie } });
    assert.equal(page.status, 200, path);
    const body = await page.text();
    assert.doesNotMatch(body, /"error": "The request failed/, path);
  }
  const provenFeed = await (await fetch(`${harness.base}/api/v1/changes?filter=proven`, { headers: { cookie: auth.cookie } })).text();
  assert.match(provenFeed, new RegExp(driftId));
  const attentionFeed = await (await fetch(`${harness.base}/api/v1/changes?filter=attention`, { headers: { cookie: auth.cookie } })).text();
  assert.doesNotMatch(attentionFeed, new RegExp(driftId), 'a proven fix must leave the attention queue');

  const prAttempt = await post(harness, auth, `/changes/${driftId}/create-pr`, {});
  assert.equal(prAttempt.status, 409);
  const prBody = await prAttempt.json();
  assert.match(String(prBody.error ?? ''), /Connect this repository through GitHub/);
  assert.equal(Number((await harness.db.get('SELECT COUNT(*) AS n FROM pull_requests'))?.n), 0);

  for (const artifact of ['packet.json', 'decision.json', 'run.json']) {
    const response = await fetch(`${harness.base}/api/v1/changes/${driftId}/artifacts/${artifact}`, { headers: { cookie: auth.cookie } });
    assert.equal(response.status, 200, artifact);
    assert.ok((await response.text()).length > 0, artifact);
  }
  const log = await fetch(`${harness.base}/api/v1/changes/${driftId}/artifacts/agent.log`, { headers: { cookie: auth.cookie } });
  assert.equal(log.status, 200);
  const blocked = await fetch(`${harness.base}/api/v1/changes/${driftId}/artifacts/secret.txt`, { headers: { cookie: auth.cookie } });
  assert.equal(blocked.status, 404);

  const otherUser = await fetch(`${harness.base}/api/v1/changes/${driftId}`, { headers: { cookie: 'dl_session=forged' }, redirect: 'manual' });
  assert.equal(otherUser.status, 401);
});
