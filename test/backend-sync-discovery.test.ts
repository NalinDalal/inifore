import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/backend/config.ts';
import { openDatabase } from '../src/backend/db.ts';
import { syncRepository } from '../src/backend/pipeline/sync.ts';
import { dashboardCounts, repoSummaries } from '../src/backend/queries.ts';
import { toRepo } from '../src/backend/db.ts';

test('repo summaries include discovered providers even without source rows', () => {
  const db = openDatabase(':memory:');
  try {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO users (id, login, created_at) VALUES (?, ?, ?)').run('usr_1', 'operator', now);
    db.prepare(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES (?, ?, 'local', 'local', 'demo', 'demo', '/tmp/demo', ?)
    `).run('repo_1', 'usr_1', now);
    db.prepare('INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES (?, ?, ?, ?)').run(
      'repo_1',
      'discovery-result',
      JSON.stringify({
        providers: [{ name: 'Slack' }, { name: 'api.partner-xyz.com' }, { name: 'Slack' }],
        selected: [],
      }),
      now,
    );

    const summary = repoSummaries(db, 'usr_1')[0];
    assert.ok(summary);
    assert.deepEqual([...summary.providers].sort(), ['Slack', 'api.partner-xyz.com']);
    assert.equal(dashboardCounts(db, 'usr_1').providers, 2);

    db.prepare(`
      INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('src_stripe', 'repo_1', 'Stripe', 'spec', 'manual', 'https://api.partner-xyz.com/stripe.json', 'custom', now);

    const merged = repoSummaries(db, 'usr_1')[0];
    assert.deepEqual([...(merged?.providers ?? [])].sort(), ['Slack', 'Stripe', 'api.partner-xyz.com']);
    assert.equal(dashboardCounts(db, 'usr_1').providers, 3);
  } finally {
    db.close();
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
  await writeFile(join(repoDir, '.driftlockrc.json'), JSON.stringify({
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
  const db = openDatabase(':memory:');
  try {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO users (id, login, created_at) VALUES (?, ?, ?)').run('usr_1', 'operator', now);
    db.prepare(`
      INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
      VALUES (?, ?, 'local', 'local', 'demo', 'demo', ?, ?)
    `).run('repo_1', 'usr_1', repoDir, now);
    db.prepare(`
      INSERT INTO repo_sources (id, repo_id, provider, kind, label, url, origin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('src_manual', 'repo_1', 'Stripe', 'spec', 'manual stripe', `${baseUrl}/manual-spec.json`, 'custom', now);

    const repoRow = db.prepare('SELECT * FROM repos WHERE id = ?').get('repo_1');
    assert.ok(repoRow);
    const repo = toRepo(repoRow);

    const first = await syncRepository({ db, config }, repo, () => {});
    assert.equal(first.sources, 2);

    const rows = db.prepare('SELECT * FROM repo_sources WHERE repo_id = ? ORDER BY provider').all('repo_1');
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

    const kv = db.prepare('SELECT value FROM repo_kv WHERE repo_id = ? AND key = ?').get('repo_1', 'discovery-result');
    assert.ok(kv);
    const discovery = JSON.parse(String(kv.value)) as { providers: Array<{ name: string }> };
    const names = discovery.providers.map((provider) => provider.name);
    assert.ok(names.includes('Slack'));
    assert.ok(names.includes('Stripe'));
    assert.ok(names.includes('api.partner-xyz.com'));

    const summary = repoSummaries(db, 'usr_1')[0];
    assert.deepEqual([...(summary?.providers ?? [])].sort(), ['Slack', 'Stripe', 'api.partner-xyz.com']);
    assert.equal(dashboardCounts(db, 'usr_1').providers, 3);

    const second = await syncRepository({ db, config }, repo, () => {});
    assert.equal(second.sources, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM repo_sources WHERE repo_id = ?').get('repo_1')?.n, 2);
  } finally {
    db.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
