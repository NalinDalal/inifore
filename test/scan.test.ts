import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan } from '../src/scan.ts';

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
