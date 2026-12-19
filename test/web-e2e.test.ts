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

const DEMO_REPO = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'repo');
const SPECS = join(import.meta.dirname, '..', 'examples', 'stripe-demo', 'specs');
const AGENT = join(import.meta.dirname, 'fixtures', 'scripted-agent.mjs');

interface Harness {
  base: string;
  db: ReturnType<typeof openDatabase>;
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
  const root = await mkdtemp(join(tmpdir(), 'driftlock-e2e-'));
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
    specUrl,
    async pullSpec(which) {
      spec = await readFile(join(SPECS, `${which}.json`), 'utf8');
    },
    async stop() {
      await worker.stop();
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await new Promise<void>((resolve) => specServer.close(() => resolve()));
      db.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function signIn(base: string): Promise<{ cookie: string; csrf: string }> {
  const response = await fetch(`${base}/auth/bootstrap?token=e2e-token`, { redirect: 'manual' });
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

function jobStatus(db: Harness['db'], type: string): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM jobs WHERE type = ? ORDER BY created_at').all(type)
    .map((row) => ({ ...row }));
}

test('acceptance: detect, investigate, prove, and refuse a local PR', { timeout: 180_000 }, async (t) => {
  const harness = await startHarness();
  t.after(async () => { await harness.stop(); });

  const auth = await signIn(harness.base);

  const repoResponse = await post(harness, auth, '/repos/local', { path: harness.repo, name: 'stripe-demo' });
  assert.equal(repoResponse.status, 303);
  const repoRow = harness.db.prepare("SELECT * FROM repos WHERE full_name = 'stripe-demo'").get();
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
  assert.equal(settingsResponse.status, 303);
  const savedSettings = harness.db.prepare('SELECT test_cmd, agent_provider, agent_model, agent_timeout_ms, max_rounds, provider_override FROM repos WHERE id = ?').get(repoId);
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
  assert.equal(sourceResponse.status, 303);
  const sourceRow = harness.db.prepare('SELECT * FROM repo_sources WHERE repo_id = ?').get(repoId);
  assert.ok(sourceRow);
  assert.equal(sourceRow.url, harness.specUrl);

  const syncResponse = await post(harness, auth, `/repos/${repoId}/sync`, {});
  assert.equal(syncResponse.status, 303);
  await drain(harness.worker);
  const baselineJob = jobStatus(harness.db, 'sync_repo')[0];
  assert.equal(baselineJob?.status, 'succeeded');
  assert.equal(harness.db.prepare('SELECT COUNT(*) AS n FROM drift_events').get()?.n, 0);

  await harness.pullSpec('new');
  const secondSync = await post(harness, auth, `/repos/${repoId}/sync`, {});
  assert.equal(secondSync.status, 303);
  await drain(harness.worker);

  const drift = harness.db.prepare('SELECT * FROM drift_events').get();
  assert.ok(drift, 'a real spec swap must create a drift event');
  const driftId = String(drift.id);
  assert.equal(drift.severity, 'breaking');
  const impacts = JSON.parse(String(drift.impacts)) as Array<{ contract: { file: string; line: number }; field: { path: string } }>;
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0]?.contract.file, 'src/invoice.mjs');
  assert.ok((impacts[0]?.field.path ?? '').includes('amount_paid'));

  const detail = await fetch(`${harness.base}/changes/${driftId}`, { headers: { cookie: auth.cookie } });
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /src\/invoice\.mjs:\d+/);
  assert.match(detailHtml, /deterministic/);

  const investigate = await post(harness, auth, `/changes/${driftId}/investigate`, {});
  assert.equal(investigate.status, 303);
  await drain(harness.worker);
  const investigation = harness.db.prepare('SELECT * FROM investigations WHERE drift_id = ?').get(driftId);
  assert.ok(investigation);
  assert.equal(investigation.status, 'succeeded');
  assert.equal(investigation.classification, 'affected');
  const verified = JSON.parse(String(investigation.verified_locations)) as Array<{ verified: boolean; path: string }>;
  assert.ok(verified.some((location) => location.verified && location.path === 'src/invoice.mjs'));

  const remediate = await post(harness, auth, `/changes/${driftId}/remediate`, {});
  assert.equal(remediate.status, 303);
  await drain(harness.worker);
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
  assert.equal(harness.db.prepare('SELECT COUNT(*) AS n FROM pull_requests').get()?.n, 0);

  const pageAfter = await fetch(`${harness.base}/changes/${driftId}`, { headers: { cookie: auth.cookie } });
  assert.equal(pageAfter.status, 200);
  const provenHtml = await pageAfter.text();
  assert.match(provenHtml, /proven/);
  assert.match(provenHtml, /red gate/);
  assert.match(provenHtml, /local checkout/);

  for (const path of ['/', '/changes', '/changes?filter=attention', '/changes?filter=proven', '/repos', `/repos/${repoId}`, '/prs', '/settings']) {
    const page = await fetch(`${harness.base}${path}`, { headers: { cookie: auth.cookie } });
    assert.equal(page.status, 200, path);
    const html = await page.text();
    assert.doesNotMatch(html, /<h1>500<\/h1>/, path);
  }
  const provenFeed = await (await fetch(`${harness.base}/changes?filter=proven`, { headers: { cookie: auth.cookie } })).text();
  assert.match(provenFeed, new RegExp(driftId));
  const attentionFeed = await (await fetch(`${harness.base}/changes?filter=attention`, { headers: { cookie: auth.cookie } })).text();
  assert.doesNotMatch(attentionFeed, new RegExp(driftId), 'a proven fix must leave the attention queue');

  const prAttempt = await post(harness, auth, `/changes/${driftId}/pull-request`, {});
  assert.equal(prAttempt.status, 303);
  const location = prAttempt.headers.get('location') ?? '';
  assert.match(location, /Connect%20this%20repository%20through%20GitHub|Connect\+this\+repository/);
  assert.equal(harness.db.prepare('SELECT COUNT(*) AS n FROM pull_requests').get()?.n, 0);

  for (const artifact of ['packet.json', 'decision.json', 'run.json']) {
    const response = await fetch(`${harness.base}/changes/${driftId}/artifact/${artifact}`, { headers: { cookie: auth.cookie } });
    assert.equal(response.status, 200, artifact);
    assert.ok((await response.text()).length > 0, artifact);
  }
  const log = await fetch(`${harness.base}/changes/${driftId}/artifact/agent.log`, { headers: { cookie: auth.cookie } });
  assert.equal(log.status, 200);
  const blocked = await fetch(`${harness.base}/changes/${driftId}/artifact/secret.txt`, { headers: { cookie: auth.cookie } });
  assert.equal(blocked.status, 404);

  const otherUser = await fetch(`${harness.base}/changes/${driftId}`, { headers: { cookie: 'dl_session=forged' }, redirect: 'manual' });
  assert.equal(otherUser.status, 303);
});
