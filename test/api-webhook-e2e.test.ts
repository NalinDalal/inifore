import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig, type WebConfig } from '../be/src/backend/config.ts';
import type { Database } from '../be/src/backend/db.ts';
import { startWorker, type Worker } from '../be/src/backend/jobs.ts';
import { createHandlers } from '../be/src/backend/worker.ts';
import { git } from '../be/src/backend/workspaces.ts';
import { createSession, csrfFor, ensureLocalUser, SESSION_COOKIE } from '../be/src/backend/auth.ts';
import { openTestDatabase } from './helpers/postgres.ts';

const FIXTURE = join(import.meta.dirname, '..', 'examples', 'stripe-webhook-demo');
const AGENT = join(import.meta.dirname, 'fixtures', 'webhook-agent.mjs');

interface Harness {
  base: string;
  db: Database;
  config: WebConfig;
  worker: Worker;
  repo: string;
  specUrl: string;
  pullSpec: (which: 'before' | 'after') => Promise<void>;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const port = addr.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function startHarness(extraEnv: Record<string, string | undefined> = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'inifore-api-webhook-'));
  const dataDir = join(root, 'data');
  const repo = join(root, 'repo');
  await cp(join(FIXTURE, 'repo'), repo, { recursive: true });
  await git(repo, ['init', '-q']);
  await git(repo, ['add', '-A']);
  await git(repo, ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'initial']);

  let spec = await readFile(join(FIXTURE, 'specs', 'before.json'), 'utf8');
  const specServer = createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] !== '/spec.json') { res.statusCode = 404; res.end('not found'); return; }
    res.setHeader('content-type', 'application/json');
    res.end(spec);
  });
  await new Promise<void>((resolve) => specServer.listen(0, '127.0.0.1', resolve));
  const addr = specServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no spec port');
  const specUrl = `http://127.0.0.1:${addr.port}/spec.json`;

  const backendPort = await freePort();
  const config = loadConfig({
    PORT: String(backendPort),
    HOST: '127.0.0.1',
    DRIFTLOCK_PUBLIC_URL: `http://127.0.0.1:${backendPort}`,
    DRIFTLOCK_SECRET: 'api-webhook-secret',
    DRIFTLOCK_DATA_DIR: dataDir,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
    DRIFTLOCK_AGENT_CMD: `node ${AGENT}`,
    DRIFTLOCK_TEST_CMD: 'node --test test/webhook.test.mjs',
    ...extraEnv,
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
    app.listen(backendPort, '127.0.0.1', resolve);
  });

  return {
    base: `http://127.0.0.1:${backendPort}`,
    db,
    config,
    worker,
    repo,
    specUrl,
    async pullSpec(which) {
      spec = await readFile(join(FIXTURE, 'specs', `${which}.json`), 'utf8');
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

async function drain(worker: Worker): Promise<void> {
  let ran = 0;
  while (await worker.tick()) {
    ran += 1;
    if (ran > 10) throw new Error('job loop did not settle');
  }
}

test('product API: Stripe webhook change detected, explained, fixed in source, and proven', { timeout: 120_000 }, async (t) => {
  const h = await startHarness();
  t.after(async () => { await h.stop(); });

  const user = await ensureLocalUser(h.db);
  const session = await createSession(h.db, user.id);
  const cookie = `${SESSION_COOKIE}=${session.token}`;
  const csrf = csrfFor(h.config.secret, session.session.id);
  const post = (path: string, body: Record<string, unknown> = {}) =>
    fetch(`${h.base}${path}`, {
      method: 'POST',
      headers: { cookie, origin: h.base, 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(body),
    });

  const repoResponse = await post('/api/v1/repos/local', { path: h.repo, name: 'stripe-webhook-demo' });
  assert.equal(repoResponse.status, 201);
  const repoId = String((await h.db.get('SELECT id FROM repos WHERE full_name = $1', ['stripe-webhook-demo']) as { id: string }).id);

  const settings = await post(`/api/v1/repos/${repoId}/settings`, {
    test_cmd: 'node --test test/webhook.test.mjs', agent_cmd: '', agent_provider: 'opencode', agent_model: 'scripted', max_rounds: '2',
  });
  assert.equal(settings.status, 200);

  const sourceResponse = await post(`/api/v1/repos/${repoId}/sources`, {
    url: h.specUrl, provider: 'Stripe', kind: 'spec', label: 'stripe-webhook-demo',
  });
  assert.equal(sourceResponse.status, 201);

  await post(`/api/v1/repos/${repoId}/sync`);
  await drain(h.worker);
  assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM drift_events'))?.n), 0, 'baseline sync must not emit a change');

  await h.pullSpec('after');
  await post(`/api/v1/repos/${repoId}/sync`);
  await drain(h.worker);

  const drift = await h.db.get('SELECT * FROM drift_events') as { id: string; severity: string; impacts: string };
  assert.ok(drift, 'spec swap must create a drift event');
  assert.equal(drift.severity, 'breaking');
  const impacts = JSON.parse(drift.impacts) as Array<{ contract: { file: string; line: number }; field: { path: string; line: number } }>;
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0]?.contract.file, 'src/webhook.mjs');
  assert.equal(impacts[0]?.field.path, 'requirements.errors');
  assert.ok((impacts[0]?.field.line ?? 0) > 0);

  const detail = await (await fetch(`${h.base}/api/v1/changes/${drift.id}`, { headers: { cookie } })).json();
  assert.equal(detail.drift.severity, 'breaking');
  assert.equal(detail.deterministic.impacts[0].field, 'requirements.errors');
  assert.equal(detail.deterministic.impacts[0].file, 'src/webhook.mjs');
  assert.equal(detail.deterministic.impacts[0].line, impacts[0]?.field.line);
  assert.match(String(detail.deterministic.impacts[0].snippet), /requirements\?\.errors/);
  assert.equal(detail.ai.investigation, null);

  const investigate = await post(`/api/v1/changes/${drift.id}/investigate`);
  assert.equal(investigate.status, 202);
  await drain(h.worker);
  const investigation = await h.db.get('SELECT status, classification, confidence, summary FROM investigations WHERE drift_id = $1', [drift.id]) as {
    status: string; classification: string; confidence: string; summary: string;
  };
  assert.equal(investigation.status, 'succeeded');
  assert.equal(investigation.classification, 'affected');
  assert.equal(investigation.confidence, 'high');
  assert.match(investigation.summary, /requirements\.errors/);

  const remediate = await post(`/api/v1/changes/${drift.id}/remediate`);
  assert.equal(remediate.status, 202);
  await drain(h.worker);
  const remediation = await h.db.get('SELECT status, report, diff, changed_files, error FROM remediations WHERE drift_id = $1', [drift.id]) as {
    status: string; report: string; diff: string; changed_files: string; error: string | null;
  };
  assert.equal(remediation.status, 'proven', String(remediation.error ?? ''));
  const report = JSON.parse(remediation.report) as { proven: boolean; proof: { gates: Array<{ name: string; passed: boolean }> } };
  assert.equal(report.proven, true);
  assert.deepEqual(report.proof.gates.map((g) => [g.name, g.passed]), [
    ['red', true], ['green', true], ['conformance', true],
  ]);
  assert.match(remediation.diff, /src\/webhook\.mjs/);
  assert.match(remediation.diff, /test\/webhook\.test\.mjs/);
  const changed = JSON.parse(remediation.changed_files) as string[];
  assert.ok(changed.includes('src/webhook.mjs'));
  assert.ok(changed.includes('test/webhook.test.mjs'));

  const final = await (await fetch(`${h.base}/api/v1/changes/${drift.id}`, { headers: { cookie } })).json();
  assert.equal(final.remediation.status, 'proven');
  assert.equal(final.remediation.proven, true);
  assert.deepEqual(final.remediation.gates.map((g: { name: string; passed: boolean }) => [g.name, g.passed]), [
    ['red', true], ['green', true], ['conformance', true],
  ]);

  const patched = await readFile(join(h.repo, 'src/webhook.mjs'), 'utf8');
  assert.match(patched, /blockingErrors/);
  assert.match(patched, /eventuallyDueErrors/);

  const pr = await post(`/api/v1/changes/${drift.id}/create-pr`);
  assert.equal(pr.status, 409);
  const prBody = await pr.json();
  assert.match(String(prBody.error ?? ''), /Connect this repository through GitHub/);

  for (const artifact of ['packet.json', 'decision.json', 'agent.log', 'run.json']) {
    const res = await fetch(`${h.base}/api/v1/changes/${drift.id}/artifacts/${artifact}`, { headers: { cookie } });
    assert.equal(res.status, 200, artifact);
  }
});

test('autopilot: a sync alone runs investigate, fix, proof without manual API actions', { timeout: 120_000 }, async (t) => {
  const h = await startHarness({ DRIFTLOCK_AUTOPILOT: '1' });
  t.after(async () => { await h.stop(); });

  const user = await ensureLocalUser(h.db);
  const session = await createSession(h.db, user.id);
  const cookie = `${SESSION_COOKIE}=${session.token}`;
  const csrf = csrfFor(h.config.secret, session.session.id);
  const post = (path: string, body: Record<string, unknown> = {}) =>
    fetch(`${h.base}${path}`, {
      method: 'POST',
      headers: { cookie, origin: h.base, 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(body),
    });

  assert.equal((await post('/api/v1/repos/local', { path: h.repo, name: 'autopilot-repo' })).status, 201);
  const repoId = String((await h.db.get('SELECT id FROM repos WHERE full_name = $1', ['autopilot-repo']) as { id: string }).id);
  assert.equal((await post(`/api/v1/repos/${repoId}/settings`, { test_cmd: 'node --test test/webhook.test.mjs', max_rounds: '2' })).status, 200);
  assert.equal((await post(`/api/v1/repos/${repoId}/sources`, { url: h.specUrl, provider: 'Stripe', kind: 'spec', label: 'local' })).status, 201);

  await post(`/api/v1/repos/${repoId}/sync`);
  await drain(h.worker);
  assert.equal(Number((await h.db.get('SELECT COUNT(*) AS n FROM drift_events'))?.n), 0);

  // Trigger only a sync; autopilot must drive investigation and remediation itself.
  await h.pullSpec('after');
  assert.equal((await post(`/api/v1/repos/${repoId}/sync`)).status, 202);
  let ticks = 0;
  while (await h.worker.tick()) {
    ticks += 1;
    if (ticks > 12) throw new Error('autopilot job chain did not settle');
  }
  assert.ok(ticks >= 3, 'sync -> investigate -> remediate should each run as background jobs');

  const drift = await h.db.get('SELECT id FROM drift_events') as { id: string };
  const investigation = await h.db.get('SELECT status, classification FROM investigations WHERE drift_id = $1', [drift.id]) as { status: string; classification: string };
  assert.equal(investigation.status, 'succeeded');
  assert.equal(investigation.classification, 'affected');
  const remediation = await h.db.get('SELECT status, report FROM remediations WHERE drift_id = $1', [drift.id]) as { status: string; report: string };
  assert.equal(remediation.status, 'proven');
  assert.equal(JSON.parse(remediation.report).proven, true);
});
