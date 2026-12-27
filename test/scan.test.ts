import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan } from '../src/scan.ts';
import { toMarkdown } from '../src/report.ts';

async function makeRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'inifore-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  return root;
}

test('scan walks a repo and returns an inventory', async () => {
  const root = await makeRepo({
    'package.json': JSON.stringify({ dependencies: { stripe: '^14.0.0' } }),
    'src/charge.ts': "const r = await fetch('https://api.stripe.com/v1/charges');",
    'node_modules/pkg/index.js': 'should be skipped',
    '.git/HEAD': 'should be skipped',
  });

  try {
    const inventory = await scan(root);

    assert.equal(inventory.filesScanned, 2);
    assert.ok(inventory.findings.length > 0);
    assert.equal(inventory.providers[0]?.name, 'Stripe');
    assert.ok(inventory.counts['direct-http'] >= 1);
    assert.ok(inventory.counts['sdk'] >= 1);
    assert.equal(inventory.state.head, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('scan surfaces unknown API hosts and SDK packages as unrecognized providers', async () => {
  const root = await makeRepo({
    'package.json': JSON.stringify({
      dependencies: {
        stripe: '^14.0.0',
        '@acme/widgets-sdk': '^1.0.0',
        '@acme/unused-sdk': '^1.0.0',
        lodash: '^4.17.21',
      },
    }),
    'src/app.ts': [
      "import Stripe from 'stripe';",
      "import { Widget } from '@acme/widgets-sdk';",
      "const partner = await fetch('https://api.partner-xyz.com/v2/things');",
      "const local = await fetch('http://localhost:3000/api');",
      "const ip = await fetch('http://10.0.0.5/api');",
      'export { Stripe, Widget, partner, local, ip };',
    ].join('\n'),
  });

  try {
    const inventory = await scan(root);
    const byName = new Map(inventory.providers.map((provider) => [provider.name, provider]));

    const stripe = byName.get('Stripe');
    assert.ok(stripe);
    assert.equal(stripe.recognized, true);

    const host = byName.get('api.partner-xyz.com');
    assert.ok(host, 'unknown external host appears as an unrecognized provider');
    assert.equal(host.recognized, false);
    assert.equal(host.changelog, null);
    assert.equal(host.spec, null);
    assert.ok(host.findings.every((finding) => finding.provider === null));

    const pkg = byName.get('@acme/widgets-sdk');
    assert.ok(pkg, 'unknown API-ish SDK package appears as an unrecognized provider');
    assert.equal(pkg.recognized, false);
    assert.equal(pkg.findings.length, 2, 'manifest dependency plus import site');

    assert.equal(byName.has('lodash'), false, 'ordinary dependencies stay out');
    const unused = byName.get('@acme/unused-sdk');
    assert.ok(unused, 'unused API-ish dependency is surfaced (no silent miss)');
    assert.equal(unused.recognized, false);
    assert.equal(byName.has('localhost'), false);
    assert.equal(byName.has('10.0.0.5'), false);

    const markdown = toMarkdown(inventory);
    assert.match(markdown, /api\.partner-xyz\.com \(unrecognized\)/);
    assert.match(markdown, /@acme\/widgets-sdk \(unrecognized\)/);
    assert.match(markdown, /no mapping/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
