import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig } from '../be/src/backend/config.ts';

import { startWorker } from '../be/src/backend/jobs.ts';
import { createHandlers } from '../be/src/backend/worker.ts';
import { createApiKey } from '../be/src/backend/ai/credentials.ts';
import { openTestDatabase } from './helpers/postgres.ts';

const exec = promisify(execFile);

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

test('SSE interruption: job continues after disconnect and reconnect snapshot reflects completion', { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-sse-'));
  const dataDir = join(root, 'data');
  const workspace = join(root, 'repo');
  let hits = 0;
  const specServer = createServer((req, res) => {
    hits += 1;
    const hit = hits;
    const respond = (): void => { res.setHeader('content-type', 'application/json'); res.end(SPEC); };
    if (hit === 1) setTimeout(respond, 3000);
    else respond();
  });
  await new Promise<void>((resolve) => specServer.listen(0, '127.0.0.1', resolve));
  const specAddr = specServer.address();
  if (!specAddr || typeof specAddr === 'string') throw new Error('no spec port');
  const specUrl = `http://127.0.0.1:${specAddr.port}/spec.json`;

  const db = await openTestDatabase();
  const config = loadConfig({
    DRIFTLOCK_SECRET: 'sse-test-secret',
    DRIFTLOCK_DATA_DIR: dataDir,
    DRIFTLOCK_PUBLIC_URL: 'http://127.0.0.1:3000',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
  });
  const worker = startWorker(db, { handlers: createHandlers({ db, config }), timeoutMs: 120_000, pollMs: 100 });
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    await mkdir(join(workspace, 'src'), { recursive: true });
    await writeFile(join(workspace, 'src', 'users.mjs'), "export async function f(){ const r = await fetch('https://api.stripe.com/v1/customers/1'); const b = await r.json(); return b.id; }\n");
    await writeFile(join(workspace, '.iniforerc.json'), JSON.stringify({ sources: [{ provider: 'Stripe', kind: 'spec', label: 'local', url: specUrl }] }));
    await exec('git', ['init', '-q'], { cwd: workspace });
    await exec('git', ['config', 'user.email', 'test@example.com'], { cwd: workspace });
    await exec('git', ['config', 'user.name', 'Test'], { cwd: workspace });
    await exec('git', ['add', '-A'], { cwd: workspace });
    await exec('git', ['commit', '-qm', 'initial'], { cwd: workspace });

    const now = new Date().toISOString();
    await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['u1', 'u1', now]);
    await db.run(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at)
      VALUES ('r1', 'u1', 'local', 'o', 'r', 'o/r', $1, 'main', TRUE, $2)`, [workspace, now]);
    const { rawKey } = await createApiKey(db, { userId: 'u1', name: 'sse-writer', scopes: ['write'] });
    const headers = { authorization: `Bearer ${rawKey}`, 'content-type': 'application/json' };

    const queued = await (await fetch(`${base}/api/v1/repos/r1/sync`, { method: 'POST', headers, body: JSON.stringify({}) })).json();
    assert.ok(queued.jobId);

    // Connect SSE and read the initial snapshot.
    const controller = new AbortController();
    const sse = await fetch(`${base}/api/v1/events`, { headers: { authorization: `Bearer ${rawKey}`, accept: 'text/event-stream' }, signal: controller.signal });
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (!buf.includes('event: snapshot')) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
    }
    assert.match(buf, /event: snapshot/);

    // Simulate network interruption: drop the SSE connection mid-job.
    controller.abort();
    try { await reader.cancel(); } catch { /* already closed */ }

    // Job must continue in the backend regardless of the dropped connection.
    const deadline = Date.now() + 30_000;
    let job: { status?: string } = {};
    while (Date.now() < deadline) {
      job = await (await fetch(`${base}/api/v1/jobs/${queued.jobId}`, { headers })).json();
      if (job.status === 'succeeded' || job.status === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(job.status, 'succeeded', 'job must complete after SSE disconnect');

    // Reconnect: fresh snapshot reflects the completed job, no duplicate execution.
    const sse2 = await fetch(`${base}/api/v1/events`, { headers: { authorization: `Bearer ${rawKey}`, accept: 'text/event-stream' } });
    assert.equal(sse2.status, 200);
    const reader2 = sse2.body!.getReader();
    let buf2 = '';
    while (!buf2.includes('event: snapshot')) {
      const { done, value } = await reader2.read();
      if (done) break;
      buf2 += decoder.decode(value, { stream: true });
    }
    assert.match(buf2, new RegExp(queued.jobId));
    assert.match(buf2, /succeeded/);
    await reader2.cancel();

    const syncJobs = await db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'sync_repo'") as { n: string };
    assert.equal(Number(syncJobs.n), 1, 'exactly one sync job row: disconnect/reconnect must not duplicate work');
  } finally {
    await worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => specServer.close(() => resolve()));
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
