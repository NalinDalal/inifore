import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { openDatabase } from '../be/src/backend/db.ts';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';

const exec = promisify(execFile);
const ROOT = join(import.meta.dirname, '..');

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const { port } = addr;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await predicate()) return; } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function kill(child: ChildProcess): void {
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}

const SPEC = JSON.stringify({
  openapi: '3.0.0',
  paths: {
    '/v1/customers/{id}': {
      get: {
        responses: {
          '200': {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' }, username: { type: 'string' } } } } },
          },
        },
      },
    },
  },
});

test('backend crash recovery: interrupted sync job is reconciled and completes exactly once after restart', { timeout: 180_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-crash-'));
  const dataDir = join(root, 'data');
  const workspace = join(root, 'repo');
  const backendPort = await freePort();

  // Slow spec server: first fetch delays 10s (job in-flight at kill time), later fetches are instant.
  let specHits = 0;
  const specServer = createServer((req, res) => {
    specHits += 1;
    const hit = specHits;
    const respond = (): void => {
      res.setHeader('content-type', 'application/json');
      res.end(SPEC);
    };
    if (hit === 1) setTimeout(respond, 10_000);
    else respond();
  });
  await new Promise<void>((resolve) => specServer.listen(0, '127.0.0.1', resolve));
  const specAddr = specServer.address();
  if (!specAddr || typeof specAddr === 'string') throw new Error('no spec port');
  const specUrl = `http://127.0.0.1:${specAddr.port}/spec.json`;

  const databaseUrl = await createTestDatabaseUrl();
  let rawKey = '';
  let backend: ChildProcess | null = null;
  try {
    await mkdir(join(workspace, 'src'), { recursive: true });
    await writeFile(join(workspace, 'src', 'users.mjs'), "export async function f(){ const r = await fetch('https://api.stripe.com/v1/customers/1'); const b = await r.json(); return b.username; }\n");
    await writeFile(join(workspace, '.iniforerc.json'), JSON.stringify({ sources: [{ provider: 'Stripe', kind: 'spec', label: 'local', url: specUrl }] }));
    await exec('git', ['init', '-q'], { cwd: workspace });
    await exec('git', ['config', 'user.email', 'test@example.com'], { cwd: workspace });
    await exec('git', ['config', 'user.name', 'Test'], { cwd: workspace });
    await exec('git', ['add', '-A'], { cwd: workspace });
    await exec('git', ['commit', '-qm', 'initial'], { cwd: workspace });

    // Seed the database the backend will open.
    const seedDb = await openDatabase(databaseUrl);
    try {
      const now = new Date().toISOString();
      await seedDb.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'u1', now]);
      await seedDb.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
        VALUES ('r1', 'u1', 'local', 'o', 'r', 'o/r', $1, 'main', TRUE, $2)`, [workspace, now]);
      const createdKey = await createApiKey(seedDb, { userId: 'u1', name: 'writer', scopes: ['write'] });
      // A stale one-shot investigate job from a previous life: must be reconciled to failed, never retried to success.
      await seedDb.run(`INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at, started_at, heartbeat_at)
        VALUES ('job-stale-inv', 'u1', 'investigate', 'running', 40, 'agent is reading', '{"driftId":"missing"}', 1, 1, 'investigate:missing', $1, $2, $3, $4)`,
        [now, now, now, now]);
      rawKey = createdKey.rawKey;
    } finally {
      await seedDb.close();
    }

    const env = {
      ...process.env,
      PORT: String(backendPort),
      HOST: '127.0.0.1',
      INIFORE_SECRET: 'crash-test-secret-value',
      INIFORE_PUBLIC_URL: `http://127.0.0.1:${backendPort}`,
      INIFORE_DATA_DIR: dataDir,
      DRIFTLOCK_DATA_DIR: dataDir,
      DATABASE_URL: databaseUrl,
      INIFORE_AGENT_CMD: '',
      DRIFTLOCK_AGENT_CMD: '',
      INIFORE_MANAGED_AI_API_KEY: '',
      DRIFTLOCK_MANAGED_AI_API_KEY: '',
    };
    const headers = { authorization: `Bearer ${rawKey}`, 'content-type': 'application/json' };
    const jobUrl = (id: string): string => `http://127.0.0.1:${backendPort}/api/v1/jobs/${id}`;

    const spawnBackend = (): ChildProcess => spawn(process.execPath, ['be/src/backend/main.ts'], { cwd: ROOT, env, stdio: 'ignore' });

    backend = spawnBackend();
    await waitFor(async () => (await fetch(`http://127.0.0.1:${backendPort}/api/v1/healthz`).catch(() => null))?.ok === true, 15_000, 'backend health after first start');

    // Startup reconciliation: stale one-shot job must be terminal failed, not silently succeeded.
    const stale = await (await fetch(jobUrl('job-stale-inv'), { headers })).json();
    assert.equal(stale.status, 'failed', 'stale one-shot job must be reconciled to failed at startup');
    assert.match(String(stale.error ?? stale.message ?? ''), /interrupt|manual|retry/i);

    // Queue a real sync; the first spec fetch will hang ~10s inside ingest.
    const queued = await (await fetch(`http://127.0.0.1:${backendPort}/api/v1/repos/r1/sync`, { method: 'POST', headers, body: JSON.stringify({}) })).json();
    assert.ok(queued.jobId, 'sync job queued');
    await waitFor(async () => {
      const job = await (await fetch(jobUrl(queued.jobId), { headers })).json();
      return job.status === 'running';
    }, 15_000, 'sync job to be running');

    // Unexpected termination mid-job.
    kill(backend);
    backend = null;
    await new Promise((resolve) => setTimeout(resolve, 500));

    // Restart: recovery must requeue the interrupted retryable sync.
    backend = spawnBackend();
    await waitFor(async () => (await fetch(`http://127.0.0.1:${backendPort}/api/v1/healthz`).catch(() => null))?.ok === true, 15_000, 'backend health after restart');

    let finalJob: { status?: string; attempt?: number } = {};
    await waitFor(async () => {
      finalJob = await (await fetch(jobUrl(queued.jobId), { headers })).json();
      return finalJob.status === 'succeeded' || finalJob.status === 'failed';
    }, 60_000, 'sync job to reach terminal state after restart');
    assert.equal(finalJob.status, 'succeeded', `interrupted sync must complete after restart, got ${JSON.stringify(finalJob)}`);
    assert.equal(finalJob.attempt, 2, 'sync must have been retried exactly once after the crash');

    // While frontend is down the whole time, backend stayed authoritative.
    const health = await (await fetch(`http://127.0.0.1:${backendPort}/api/v1/healthz`)).json();
    assert.equal(health.ok, true);
  } finally {
    if (backend) kill(backend);
    await new Promise<void>((resolve) => specServer.close(() => resolve()));
    await dropTestDatabase(databaseUrl).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});
