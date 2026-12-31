import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { loadConfig } from '../be/src/backend/config.ts';
import {
  deleteRepoSource,
  getRepoForUser,
  insertRepoSource,
  listRepos,
  listRepoSources,
  listRepoSourcesForSync,
  nowIso,
  removeRepoForUser,
  repoById,
  setRepoMonitoring,
  toRepo,
  upsertRepoSource,
} from '../be/src/backend/db.ts';
import type { Database, RepoRow } from '../be/src/backend/db.ts';
import { syncRepository } from '../be/src/backend/pipeline/sync.ts';
import { instrumentDatabase, openTestDatabase } from './helpers/postgres.ts';

const OLD_SPEC = JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'Order API', version: '1.0.0' },
  paths: {
    '/invoices': {
      get: {
        responses: {
          '200': {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    amount_paid: { type: 'number' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

const NEW_SPEC = JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'Order API', version: '1.1.0' },
  paths: {
    '/invoices': {
      get: {
        responses: {
          '200': {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    amount_paid: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

async function seedRepo(
  db: Database,
  input: { userId: string; login: string; repoId: string; workspace: string; createdAt?: string },
): Promise<void> {
  const createdAt = input.createdAt ?? nowIso();
  await db.run(
    'INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
    [input.userId, input.login, createdAt],
  );
  await db.run(`
    INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
    VALUES ($1, $2, 'local', 'local', $3, $4, $5, $6)
  `, [input.repoId, input.userId, input.repoId, input.repoId, input.workspace, createdAt]);
}

async function repoRow(db: Database, repoId: string): Promise<RepoRow> {
  const row = await db.get('SELECT * FROM repos WHERE id = $1', [repoId]);
  assert.ok(row);
  return toRepo(row);
}

interface SpecServer {
  url: string;
  setSpec: (spec: string) => void;
  close: () => Promise<void>;
}

async function startSpecServer(initialSpec: string): Promise<SpecServer> {
  let spec = initialSpec;
  const server = createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] !== '/spec.json') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(spec);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${address.port}/spec.json`,
    setSpec: (next) => { spec = next; },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function createSyncFixture(t: TestContext): Promise<{
  db: Database;
  repo: RepoRow;
  server: SpecServer;
  sync: (report?: (progress: number, message: string) => void | Promise<void>) => Promise<Awaited<ReturnType<typeof syncRepository>>>;
}> {
  const root = await mkdtemp(join(tmpdir(), 'inifore-sync-async-'));
  const repoDir = join(root, 'repo');
  await mkdir(join(repoDir, 'src'), { recursive: true });
  await writeFile(join(repoDir, 'src/index.ts'), 'export const ready = true;\n');
  const server = await startSpecServer(OLD_SPEC);
  const config = loadConfig({
    DRIFTLOCK_DATA_DIR: join(root, 'data'),
    DRIFTLOCK_SECRET: 'test-secret',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
  });
  const db = await openTestDatabase();
  await seedRepo(db, { userId: 'usr_1', login: 'operator', repoId: 'repo_1', workspace: repoDir });
  await upsertRepoSource(db, 'repo_1', { id: 'src_spec', provider: 'Stripe', kind: 'spec', label: 'sandbox', url: server.url });
  t.after(async () => {
    await db.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  const repo = await repoRow(db, 'repo_1');
  return {
    db,
    repo,
    server,
    sync: (report) => syncRepository({ db, config }, repo, report ?? (() => {})),
  };
}

test('repo and repo-source persistence helpers are async, scoped, and deduped', async () => {
  const db = await openTestDatabase();
  try {
    const now = nowIso();
    await seedRepo(db, { userId: 'usr_1', login: 'one', repoId: 'repo_1', workspace: '/tmp/one', createdAt: now });
    await seedRepo(db, { userId: 'usr_2', login: 'two', repoId: 'repo_2', workspace: '/tmp/two', createdAt: now });

    assert.equal((await getRepoForUser(db, 'usr_1', 'repo_1'))?.id, 'repo_1');
    assert.equal(await getRepoForUser(db, 'usr_2', 'repo_1'), null);
    assert.equal((await repoById(db, 'repo_1'))?.user_id, 'usr_1');
    assert.deepEqual((await listRepos(db, 'usr_1')).map((repo) => repo.id), ['repo_1']);
    assert.deepEqual((await listRepos(db, 'usr_2')).map((repo) => repo.id), ['repo_2']);

    const inserted = await insertRepoSource(db, 'repo_1', {
      id: 'src_1',
      provider: 'Stripe',
      kind: 'spec',
      label: 'zeta',
      url: 'https://a.example/spec.json',
      origin: 'registry',
      created_at: '2026-01-02T00:00:00.000Z',
    });
    assert.equal(inserted, true);
    await upsertRepoSource(db, 'repo_1', {
      id: 'src_2',
      provider: 'Slack',
      kind: 'changelog',
      label: 'beta',
      url: 'https://b.example/changelog.rss',
    });
    // Upsert dedupes on (repo_id, url) and updates metadata in place.
    await upsertRepoSource(db, 'repo_1', {
      id: 'src_ignored',
      provider: 'Stripe',
      kind: 'docs',
      label: 'renamed',
      url: 'https://a.example/spec.json',
    });

    const sources = await listRepoSources(db, 'repo_1');
    assert.equal(sources.length, 2);
    assert.deepEqual(sources.map((source) => source.provider), ['Slack', 'Stripe']);
    const stripe = sources.find((source) => source.url === 'https://a.example/spec.json');
    assert.ok(stripe);
    assert.equal(stripe.id, 'src_1');
    assert.equal(stripe.kind, 'docs');
    assert.equal(stripe.label, 'renamed');
    assert.equal(stripe.origin, 'registry');
    assert.equal(stripe.created_at, '2026-01-02T00:00:00.000Z');
    const syncSources = await listRepoSourcesForSync(db, 'repo_1');
    assert.deepEqual(syncSources.map((source) => source.provider), ['Slack', 'Stripe']);

    // Deletes are scoped to the owning repo.
    assert.equal(await deleteRepoSource(db, 'repo_2', 'src_1'), false);
    assert.equal(await deleteRepoSource(db, 'repo_1', 'src_1'), true);
    assert.equal((await listRepoSources(db, 'repo_1')).length, 1);

    await setRepoMonitoring(db, 'usr_2', 'repo_1', false);
    assert.equal((await repoById(db, 'repo_1'))?.monitoring, true);
    await setRepoMonitoring(db, 'usr_1', 'repo_1', false);
    assert.equal((await repoById(db, 'repo_1'))?.monitoring, false);

    await removeRepoForUser(db, 'usr_2', 'repo_1');
    assert.ok(await repoById(db, 'repo_1'));
    await removeRepoForUser(db, 'usr_1', 'repo_1');
    assert.equal(await repoById(db, 'repo_1'), null);
    assert.equal(await getRepoForUser(db, 'usr_1', 'repo_1'), null);
  } finally {
    await db.close();
  }
});

test('sync awaits async reports and persists evidence before drift and repo status', async (t) => {
  const fixture = await createSyncFixture(t);
  const { db, server, sync } = fixture;
  await sync();
  const baselineSyncedAt = (await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at;
  assert.ok(typeof baselineSyncedAt === 'string');

  server.setSpec(NEW_SPEC);
  const progress: number[] = [];
  let at75: { drift: number; evidence: number; ingestState: unknown; lastSyncedAt: unknown } | null = null;
  let at95: { drift: number; evidence: number; lastSyncedAt: unknown; status: unknown } | null = null;

  const result = await sync(async (value) => {
    progress.push(value);
    if (value === 75) {
      // If sync did not await this report, drift insertion would finish during the delay.
      await new Promise((resolve) => setTimeout(resolve, 25));
      at75 = {
        drift: Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n),
        evidence: Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n),
        ingestState: (await db.get("SELECT value FROM repo_kv WHERE repo_id = $1 AND key = 'ingest-state'", ['repo_1']))?.value,
        lastSyncedAt: (await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at,
      };
    }
    if (value === 95) {
      at95 = {
        drift: Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n),
        evidence: Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n),
        lastSyncedAt: (await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at,
        status: (await db.get('SELECT last_sync_status FROM repos WHERE id = $1', ['repo_1']))?.last_sync_status,
      };
    }
  });

  assert.deepEqual(progress, [5, 20, 35, 50, 75, 95]);
  assert.equal(result.events, 1);
  assert.equal(result.breaking, 1);
  assert.ok(at75);
  const observed75: { drift: number; evidence: number; ingestState: unknown; lastSyncedAt: unknown } = at75;
  assert.equal(observed75.drift, 0, 'drift rows are inserted only after report(75) completes');
  assert.equal(observed75.evidence, 2, 'evidence rows are stored before report(75)');
  assert.match(String(observed75.ingestState), /"latest"/);
  assert.equal(observed75.lastSyncedAt, baselineSyncedAt, 'repo sync status is not written before report(75)');
  assert.ok(at95);
  const observed95: { drift: number; evidence: number; lastSyncedAt: unknown; status: unknown } = at95;
  assert.equal(observed95.drift, 1, 'drift rows exist before report(95)');
  assert.equal(observed95.evidence, 2);
  assert.notEqual(observed95.lastSyncedAt, baselineSyncedAt, 'repo sync status is recorded before report(95)');
  assert.equal(observed95.status, 'ok');
});

test('sync propagates evidence persistence failures without writing downstream drift or repo status', async (t) => {
  const fixture = await createSyncFixture(t);
  const { db, server, sync } = fixture;
  await sync();
  const baselineSyncedAt = (await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at;
  assert.ok(typeof baselineSyncedAt === 'string');

  server.setSpec(NEW_SPEC);
  const restore = instrumentDatabase(db, {
    failWhen: (sql) => sql.includes('INSERT INTO evidence'),
  });
  try {
    await assert.rejects(sync(), /injected persistence failure/);
  } finally {
    restore();
  }
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n), 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 1);
  assert.equal((await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at, baselineSyncedAt);
  assert.equal((await db.get('SELECT last_sync_status FROM repos WHERE id = $1', ['repo_1']))?.last_sync_status, 'ok');
});

test('sync propagates repo status persistence failures after earlier writes', async (t) => {
  const fixture = await createSyncFixture(t);
  const { db, server, sync } = fixture;
  await sync();
  const baselineSyncedAt = (await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at;
  assert.ok(typeof baselineSyncedAt === 'string');

  server.setSpec(NEW_SPEC);
  const restore = instrumentDatabase(db, {
    failWhen: (sql) => sql.includes('UPDATE repos SET last_synced_at'),
  });
  try {
    await assert.rejects(sync(), /injected persistence failure/);
  } finally {
    restore();
  }
  // The writes before the status update already happened; there is no transaction around sync.
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n), 1);
  assert.equal((await db.get('SELECT last_synced_at FROM repos WHERE id = $1', ['repo_1']))?.last_synced_at, baselineSyncedAt);
  assert.equal((await db.get('SELECT last_sync_status FROM repos WHERE id = $1', ['repo_1']))?.last_sync_status, 'ok');
});

test('sync dedupes repeated discovery sources, evidence snapshots, and drift events', async (t) => {
  const fixture = await createSyncFixture(t);
  const { db, server, sync } = fixture;

  const baseline = await sync();
  assert.equal(baseline.events, 0);
  assert.equal(baseline.sources, 1);
  const baselineState = (await db.get("SELECT value FROM repo_kv WHERE repo_id = $1 AND key = 'ingest-state'", ['repo_1']))?.value;
  assert.equal(typeof baselineState, 'string');

  const unchanged = await sync();
  assert.equal(unchanged.events, 0);
  assert.equal(unchanged.sources, 1);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM repo_sources WHERE repo_id = $1', ['repo_1']))?.n), 1);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 1);

  server.setSpec(NEW_SPEC);
  const changed = await sync();
  assert.equal(changed.events, 1);
  assert.equal(changed.breaking, 1);
  assert.equal(changed.sources, 1);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM repo_sources WHERE repo_id = $1', ['repo_1']))?.n), 1);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n), 1);
  const drift = await db.get('SELECT event_key, summary, severity FROM drift_events WHERE repo_id = $1', ['repo_1']);
  assert.ok(drift);
  assert.equal(drift.severity, 'breaking');

  const repeated = await sync();
  assert.equal(repeated.events, 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n), 1);

  // Replaying the same old -> new transition must hit the uniqueness guards instead of duplicating rows.
  await db.run("UPDATE repo_kv SET value = $1 WHERE repo_id = $2 AND key = 'ingest-state'", [String(baselineState), 'repo_1']);
  const replayed = await sync();
  assert.equal(replayed.events, 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM evidence WHERE repo_id = $1', ['repo_1']))?.n), 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM drift_events WHERE repo_id = $1', ['repo_1']))?.n), 1);
});
