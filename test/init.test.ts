import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { initRepo } from '../src/init.ts';
import { parseBaseline } from '../src/observer/baseline.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';
import { observe } from '../src/observer/observe.ts';
import { parseWatchFile } from '../src/observer/sources.ts';

const exec = promisify(execFile);

async function makeRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'inifore-init-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  return root;
}

test('init writes inventory, contracts, discovery, and watch artifacts', async () => {
  const repo = await makeRepo({
    'package.json': JSON.stringify({
      dependencies: {
        stripe: '^14.0.0',
        '@slack/web-api': '^7.0.0',
        '@acme/widgets-sdk': '^1.0.0',
      },
    }),
    'src/billing.ts': [
      "import Stripe from 'stripe';",
      "import { WebClient } from '@slack/web-api';",
      "import { Widget } from '@acme/widgets-sdk';",
      'const customer = await stripe.customers.retrieve(id);',
      'const email = customer.email;',
      "const partner = await fetch('https://api.partner-xyz.com/v2/things');",
      'export { email, WebClient, Widget, partner };',
    ].join('\n'),
  });

  try {
    const result = await initRepo({ repo });
    assert.equal(result.baselinePath, null);
    assert.equal(result.outDir, join(repo, '.driftlock'));

    for (const name of ['inventory.json', 'inventory.md', 'contracts.json', 'discovery.json', 'watch.json']) {
      const text = await readFile(join(repo, '.driftlock', name), 'utf8');
      assert.ok(text.length > 0, name);
    }

    const byName = new Map(result.inventory.providers.map((provider) => [provider.name, provider]));
    assert.equal(byName.get('Stripe')?.recognized, true);
    assert.equal(byName.get('Slack')?.recognized, true);
    assert.equal(byName.get('api.partner-xyz.com')?.recognized, false);
    assert.equal(byName.get('@acme/widgets-sdk')?.recognized, false);

    assert.ok(result.contracts.contracts.length > 0);
    assert.ok(result.contracts.contracts.some((contract) => contract.fields.some((field) => field.path === 'email')));

    const watchText = await readFile(join(repo, '.driftlock', 'watch.json'), 'utf8');
    const parsedWatch = parseWatchFile(watchText);
    const ids = parsedWatch.map((source) => source.id).sort();
    assert.deepEqual(ids, ['Slack:changelog', 'Stripe:changelog', 'Stripe:spec']);
    const slack = result.sources.find((source) => source.id === 'Slack:changelog');
    assert.equal(slack?.kind, 'changelog');
    assert.match(slack?.url ?? '', /api\.slack\.com\/changelog/);

    const discovery = JSON.parse(await readFile(join(repo, '.driftlock', 'discovery.json'), 'utf8')) as {
      providers: Array<{ name: string }>;
      selected: Array<{ provider: string; kind: string }>;
      unresolved: Array<{ provider: string; reason: string }>;
    };
    assert.ok(discovery.providers.some((provider) => provider.name === 'Slack'));
    assert.ok(discovery.selected.some((candidate) => candidate.provider === 'Slack' && candidate.kind === 'changelog'));
    assert.ok(discovery.unresolved.some((item) => item.provider === 'api.partner-xyz.com'));
    assert.ok(discovery.unresolved.some((item) => item.provider === '@acme/widgets-sdk'));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('init --baseline stores a local spec baseline that observe can reuse', async () => {
  const repo = await makeRepo({
    'package.json': JSON.stringify({ dependencies: { stripe: '^14.0.0' } }),
    'openapi.json': JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Stripe local contract', version: '2023-10-16' },
      paths: {},
    }),
    'src/app.ts': "import Stripe from 'stripe';\nexport const client = new Stripe('key');\n",
  });

  try {
    const result = await initRepo({ repo, baseline: true });
    assert.equal(result.baselineEstablished, 1);
    assert.deepEqual(result.baselineFailed, []);
    assert.ok(result.baselinePath);

    const baselineText = await readFile(join(repo, '.driftlock', 'baseline.json'), 'utf8');
    const baseline = parseBaseline(baselineText);
    assert.ok(baseline.sources['Stripe:spec'], 'baseline is keyed by the watch source id');
    assert.match(baseline.sources['Stripe:spec'].url, /^file:\/\//);

    const sources = parseWatchFile(await readFile(join(repo, '.driftlock', 'watch.json'), 'utf8'));
    assert.equal(sources.length, 1);
    const second = await observe(sources, baseline, httpFetcher);
    assert.equal(second.events.length, 0);
    assert.deepEqual(second.unchanged, ['Stripe:spec']);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('init --baseline reports failed sources and still writes a baseline', async () => {
  const repo = await makeRepo({
    'package.json': JSON.stringify({ dependencies: { stripe: '^14.0.0' } }),
    'openapi.json': JSON.stringify({ openapi: '3.0.0', info: { title: 'Stripe local contract', version: '1' }, paths: {} }),
    'src/app.ts': "import Stripe from 'stripe';\n",
  });

  try {
    const result = await initRepo({
      repo,
      baseline: true,
      fetcher: async () => ({ status: 0, body: null, etag: null }),
    });
    assert.equal(result.baselineEstablished, 0);
    assert.equal(result.baselineFailed.length, 1);
    assert.match(result.baselineFailed[0], /Stripe:spec: fetch failed/);
    const baseline = parseBaseline(await readFile(join(repo, '.driftlock', 'baseline.json'), 'utf8'));
    assert.deepEqual(baseline.sources, {});
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('CLI init subcommand writes artifacts and exits zero', async () => {
  const repo = await makeRepo({
    'package.json': JSON.stringify({ dependencies: { stripe: '^14.0.0' } }),
    'src/app.ts': "import Stripe from 'stripe';\n",
  });
  try {
    const root = join(import.meta.dirname, '..');
    const { stdout } = await exec(process.execPath, ['src/cli.ts', 'init', repo, '--quiet'], { cwd: root });
    assert.equal(stdout, '');
    const inventory = JSON.parse(await readFile(join(repo, '.driftlock', 'inventory.json'), 'utf8')) as {
      providers: Array<{ name: string }>;
    };
    assert.ok(inventory.providers.some((provider) => provider.name === 'Stripe'));
    const watch = parseWatchFile(await readFile(join(repo, '.driftlock', 'watch.json'), 'utf8'));
    assert.ok(watch.some((source) => source.id === 'Stripe:spec'));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
