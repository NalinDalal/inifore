import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../be/src/backend/config.ts';
import { syncRepository } from '../be/src/backend/pipeline/sync.ts';
import { dashboardCounts, repoSummaries } from '../be/src/backend/queries.ts';
import { toRepo } from '../be/src/backend/db.ts';
import { openTestDatabase } from './helpers/postgres.ts';

test('repo summaries include discovered providers even without source rows', async () => {
  const db = await openTestDatabase();
  try {
    const now = new Date().toISOString();
    await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['usr_1', 'operator', now]);
    await db.run(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES ($1, $2, 'local', 'local', 'demo', 'demo', '/tmp/demo', $3)
    `, ['repo_1', 'usr_1', now]);
    await db.run('INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES ($1, $2, $3, $4)', [
      'repo_1',
      'discovery-result',
      JSON.stringify({
        providers: [{ name: 'Slack' }, { name: 'api.partner-xyz.com' }, { name: 'Slack' }],
        selected: [],
      }),
      now,
    ]);

    const summary = (await repoSummaries(db, 'usr_1'))[0];
    assert.ok(summary);
    assert.deepEqual([...summary.providers].sort(), ['Slack', 'api.partner-xyz.com']);
    assert.equal((await dashboardCounts(db, 'usr_1')).providers, 2);

    await db.run(`
      INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, ['src_stripe', 'repo_1', 'Stripe', 'spec', 'manual', 'https://api.partner-xyz.com/stripe.json', 'custom', now]);

    const merged = (await repoSummaries(db, 'usr_1'))[0];
    assert.deepEqual([...(merged?.providers ?? [])].sort(), ['Slack', 'Stripe', 'api.partner-xyz.com']);
    assert.equal((await dashboardCounts(db, 'usr_1')).providers, 3);
  } finally {
    await db.close();
  }
});

test('sync preserves manual sources, auto-inserts missing providers, and persists discovery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-sync-'));
  const repoDir = join(root, 'repo');
  await mkdir(join(repoDir, 'src'), { recursive: true });
  await writeFile(join(repoDir, 'package.json'), JSON.stringify({
    dependencies: { stripe: '^14.0.0', '@slack/web-api': '^7.0.0' },
  }));
  await writeFile(join(repoDir, 'src/app.ts'), [
    "import Stripe from 'stripe';",
    "import { WebClient } from '@slack/web-api';",
    "const partner = await fetch('https://api.partner-xyz.com/v2/things');",
    'export { Stripe, WebClient, partner };',
  ].join('\n'));

  const spec = JSON.stringify({
    openapi: '3.0.0',
    info: { title: 'Stripe contract', version: '2023-10-16' },
    paths: {},
  });
  const server = createServer((req, res) => {
    if (req.url === '/manual-spec.json') {
      res.setHeader('content-type', 'application/json');
      res.end(spec);
      return;
    }
    if (req.url === '/slack-changelog.rss') {
      res.setHeader('content-type', 'text/plain');
      res.end('Slack changelog entry 1\n');
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  await writeFile(join(repoDir, '.iniforerc.json'), JSON.stringify({
    sources: [{
      provider: 'Slack',
      kind: 'changelog',
      label: 'declared slack changelog',
      url: `${baseUrl}/slack-changelog.rss`,
    }],
  }));

  const config = loadConfig({
    DRIFTLOCK_DATA_DIR: join(root, 'data'),
    DRIFTLOCK_SECRET: 'test-secret',
  });
  const db = await openTestDatabase();
  try {
    const now = new Date().toISOString();
    await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', ['usr_1', 'operator', now]);
    await db.run(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES ($1, $2, 'local', 'local', 'demo', 'demo', $3, $4)
    `, ['repo_1', 'usr_1', repoDir, now]);
    await db.run(`
      INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, ['src_manual', 'repo_1', 'Stripe', 'spec', 'manual stripe', `${baseUrl}/manual-spec.json`, 'custom', now]);

    const repoRow = await db.get('SELECT * FROM repos WHERE id = $1', ['repo_1']);
    assert.ok(repoRow);
    const repo = toRepo(repoRow);

    const first = await syncRepository({ db, config }, repo, () => {});
    assert.equal(first.sources, 2);

    const rows = await db.all('SELECT * FROM repo_sources WHERE repo_id = $1 ORDER BY provider', ['repo_1']);
    assert.equal(rows.length, 2);
    const stripe = rows.find((row) => row.provider === 'Stripe');
    assert.ok(stripe);
    assert.equal(stripe.id, 'src_manual');
    assert.equal(stripe.url, `${baseUrl}/manual-spec.json`);
    assert.equal(stripe.label, 'manual stripe');
    const slack = rows.find((row) => row.provider === 'Slack');
    assert.ok(slack, 'missing provider source is inserted even when another source exists');
    assert.equal(slack.kind, 'changelog');
    assert.equal(slack.url, `${baseUrl}/slack-changelog.rss`);
    assert.equal(slack.origin, 'custom');

    const kv = await db.get('SELECT value FROM repo_kv WHERE repo_id = $1 AND key = $2', ['repo_1', 'discovery-result']);
    assert.ok(kv);
    const discovery = JSON.parse(String(kv.value)) as { providers: Array<{ name: string }> };
    const names = discovery.providers.map((provider) => provider.name);
    assert.ok(names.includes('Slack'));
    assert.ok(names.includes('Stripe'));
    assert.ok(names.includes('api.partner-xyz.com'));

    const summary = (await repoSummaries(db, 'usr_1'))[0];
    assert.deepEqual([...(summary?.providers ?? [])].sort(), ['Slack', 'Stripe', 'api.partner-xyz.com']);
    assert.equal((await dashboardCounts(db, 'usr_1')).providers, 3);

    const second = await syncRepository({ db, config }, repo, () => {});
    assert.equal(second.sources, 2);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM repo_sources WHERE repo_id = $1', ['repo_1']))?.n), 2);
  } finally {
    await db.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
