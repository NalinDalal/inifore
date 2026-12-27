import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assessTestIntegrity, buildReport } from '../src/agent/loop.ts';
import { runFix } from '../src/agent/fixRun.ts';
import type { FixArgs } from '../src/agent/fixRun.ts';
import type { Fetcher } from '../src/observer/types.ts';

const exec = promisify(execFile);

test('assessTestIntegrity detects missing and added titles', () => {
  const integrity = assessTestIntegrity(['a', 'b'], ['b', 'c']);
  assert.equal(integrity.preserved, false);
  assert.deepEqual(integrity.missingTitles, ['a']);
  assert.deepEqual(integrity.addedTitles, ['c']);
});

test('buildReport is not proven when integrity is broken', () => {
  const report = buildReport({
    rounds: [],
    changedFiles: ['src/report.mjs'],
    integrity: { preserved: false, missingTitles: ['old'], addedTitles: [] },
    proof: { proven: true, gates: [] },
    hadTypecheck: false,
    ranLiveIntegration: false,
  });
  assert.equal(report.proven, false);
});

test('buildReport marks proof incomplete when no proof ran', () => {
  const report = buildReport({
    rounds: [],
    changedFiles: ['src/report.mjs'],
    integrity: { preserved: true, missingTitles: [], addedTitles: [] },
    proof: null,
    hadTypecheck: false,
    ranLiveIntegration: false,
  });
  assert.equal(report.proven, false);
  assert.ok(report.unverified.some((u) => u.includes('Proof gates did not run')));
});


const OLD_SPEC = JSON.stringify({
  paths: {
    '/assets': {
      get: {
        responses: {
          '200': {
            content: { 'application/json': { schema: {
              type: 'object',
              properties: { assets: { type: 'array', items: { type: 'object', properties: {
                asset_tag: { type: 'string' },
                purchase_cost: { type: 'number' },
              } } } },
            } } },
          },
        },
      },
    },
  },
});

const NEW_SPEC = JSON.stringify({
  paths: {
    '/assets': {
      get: {
        responses: {
          '200': {
            content: { 'application/json': { schema: {
              type: 'object',
              properties: { assets: { type: 'array', items: { type: 'object', properties: {
                asset_tag: { type: 'string' },
                purchase_cost: { type: 'object', properties: { amount: { type: 'number' }, currency: { type: 'string' } } },
              } } } },
            } } },
          },
        },
      },
    },
  },
});

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd: repo });
  return stdout;
}

async function makeDemoRepo(): Promise<{ repo: string; fetcher: Fetcher }> {
  const repo = await mkdtemp(join(tmpdir(), 'inifore-fix-'));
  await git(repo, ['init']);
  await git(repo, ['config', 'user.email', 'test@example.com']);
  await git(repo, ['config', 'user.name', 'Test']);
  await mkdir(join(repo, 'src'), { recursive: true });
  await mkdir(join(repo, 'test'), { recursive: true });
  await mkdir(join(repo, '.driftlock'), { recursive: true });

  await writeFile(join(repo, 'package.json'), JSON.stringify({
    name: 'demo', private: true, type: 'module', scripts: { test: 'node --test test/' },
  }, null, 2));

  // Pre-fix source (base)
  await writeFile(join(repo, 'src/report.mjs'), `const ASSETS_URL = 'https://acme.zendesk.com/api/v2/it_asset_management/assets';
export function formatCost(cost) {
  if (typeof cost !== 'number') return String(cost);
  return \`$\${cost.toFixed(2)}\`;
}
export async function firstAssetLine(fetchImpl = fetch) {
  const res = await fetchImpl(ASSETS_URL);
  const data = await res.json();
  return \`\${data.assets[0].asset_tag}: \${formatCost(data.assets[0].purchase_cost)}\`;
}
`);

  // Old-shape tests only (the agent must add a new-shape test)
  await writeFile(join(repo, 'test/report.test.mjs'), `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCost, firstAssetLine } from '../src/report.mjs';
function fakeFetch(body) { return async () => ({ json: async () => body }); }
test('formatCost prints a numeric purchase cost', () => {
  assert.equal(formatCost(999.99), '$999.99');
});
test('formatCost tolerates a missing cost', () => {
  assert.equal(formatCost(null), 'null');
});
test('firstAssetLine renders the first asset', async () => {
  const body = { assets: [{ asset_tag: 'L-42', purchase_cost: 999.99 }] };
  const line = await firstAssetLine(fakeFetch(body));
  assert.equal(line, 'L-42: $999.99');
});
`);

  await writeFile(join(repo, '.gitignore'), '.driftlock/\nnode_modules/\n');
  // commit .gitignore but not .driftlock contents
  await git(repo, ['add', '.gitignore', 'package.json', 'src/report.mjs', 'test/report.test.mjs']);
  await git(repo, ['commit', '-m', 'base']);

  // driftlock state (gitignored) - baseline holds OLD spec, watch points to spec url
  const sourceId = 'Zendesk:spec';
  const sourceUrl = 'http://spec.local/spec.json';
  await writeFile(join(repo, '.driftlock/baseline.json'), JSON.stringify({
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    sources: {
      [sourceId]: {
        url: sourceUrl,
        kind: 'spec',
        etag: null,
        hash: 'oldhash-placeholder',
        body: OLD_SPEC,
        fetchedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  }, null, 2));

  await writeFile(join(repo, '.driftlock/contracts.json'), JSON.stringify({
    repo,
    capturedAt: '2026-01-01T00:00:00.000Z',
    filesScanned: 1,
    contracts: [
      {
        file: 'src/report.mjs',
        line: 15,
        source: 'property-access',
        provider: 'Zendesk',
        target: 'https://acme.zendesk.com/api/v2/it_asset_management/assets',
        snippet: 'const data = await res.json();',
        fields: [
          { path: 'assets[0].asset_tag', type: 'unknown', line: 15 },
          { path: 'assets[0].purchase_cost', type: 'unknown', line: 15 },
        ],
      },
    ],
    counts: { 'property-access': 1 },
  }, null, 2));

  await writeFile(join(repo, '.driftlock/watch.json'), JSON.stringify([
    { id: sourceId, url: sourceUrl, kind: 'spec' },
  ], null, 2));

  const fetcher: Fetcher = async (url) => {
    if (url === sourceUrl) return { status: 200, body: NEW_SPEC, etag: null };
    return { status: 404, body: null, etag: null };
  };

  return { repo, fetcher };
}

test('fix loop: scripted agent repairs code and adds discriminating test', async () => {
  const { repo, fetcher } = await makeDemoRepo();

  // Scripted agent: always writes the correct fix and adds a new-shape test.
  const agentPath = join(repo, 'agent.mjs');
  await writeFile(agentPath, `import { readFileSync, writeFileSync } from 'node:fs';
const srcPath = 'src/report.mjs';
const testPath = 'test/report.test.mjs';
writeFileSync(srcPath, \`const ASSETS_URL = 'https://acme.zendesk.com/api/v2/it_asset_management/assets';
export function formatCost(cost) {
  const amount = cost !== null && typeof cost === 'object' ? cost.amount : cost;
  if (typeof amount !== 'number') return String(cost);
  return \\\`$\\\${amount.toFixed(2)}\\\`;
}
export async function firstAssetLine(fetchImpl = fetch) {
  const res = await fetchImpl(ASSETS_URL);
  const data = await res.json();
  return \\\`\\\${data.assets[0].asset_tag}: \\\${formatCost(data.assets[0].purchase_cost)}\\\`;
}
\`);
const t = readFileSync(testPath, 'utf8');
if (!t.includes('current API shape')) {
  writeFileSync(testPath, t + \`
const NEW_SHAPE = { amount: 999.99, currency: 'USD' };
test('formatCost prints the amount from the current API shape', () => {
  assert.equal(formatCost(NEW_SHAPE), '$999.99');
});
test('firstAssetLine renders an asset priced by the current API shape', async () => {
  const body = { assets: [{ asset_tag: 'L-42', purchase_cost: NEW_SHAPE }] };
  const line = await firstAssetLine(fakeFetch(body));
  assert.equal(line, 'L-42: $999.99');
});
\`);
}
`);

  const args: FixArgs = {
    repo,
    watch: [],
    baselinePath: join(repo, '.driftlock', 'baseline.json'),
    contractsPath: join(repo, '.driftlock', 'contracts.json'),
    outDir: join(repo, '.driftlock'),
    update: false,
    quiet: true,
    agent: `node ${agentPath}`,
    base: 'HEAD',
    test: 'node --test test/',
    maxRounds: 2,
    allowDirty: true, // .driftlock write before preflight would not happen; but we run inside
    prepareOnly: false,
  };

  const result = await runFix(args, fetcher);
  assert.equal(result.code, 0);
  assert.ok(result.report);
  assert.equal(result.report.proven, true);
  assert.equal(result.report.integrity.preserved, true);
  assert.ok(result.report.integrity.addedTitles.some((title) => title.includes('current API shape')));
  assert.ok(result.report.proof?.gates.every((gate) => gate.passed));

  // Source was actually fixed.
  const src = await readFile(join(repo, 'src/report.mjs'), 'utf8');
  assert.match(src, /cost\.amount/);
});



test('fix loop: allows agent-localized remediation when no deterministic impacts exist', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'inifore-fix-noimpact-'));
  await git(repo, ['init']);
  await git(repo, ['config', 'user.email', 'test@example.com']);
  await git(repo, ['config', 'user.name', 'Test']);
  await mkdir(join(repo, 'src'), { recursive: true });
  await mkdir(join(repo, 'test'), { recursive: true });
  await mkdir(join(repo, '.driftlock'), { recursive: true });

  await writeFile(join(repo, 'package.json'), JSON.stringify({
    name: 'demo', private: true, type: 'module', scripts: { test: 'node --test test/' },
  }, null, 2));

  await writeFile(join(repo, 'src/report.mjs'), `export function formatCost(cost) {
  if (typeof cost !== 'number') return String(cost);
  return \`$\${cost.toFixed(2)}\`;
}
`);
  await writeFile(join(repo, 'test/report.test.mjs'), `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCost } from '../src/report.mjs';
test('formatCost prints a numeric purchase cost', () => {
  assert.equal(formatCost(999.99), '$999.99');
});
`);
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'base']);

  const agentPath = join(repo, 'agent.mjs');
  await writeFile(agentPath, [
    "import { readFileSync, writeFileSync } from 'node:fs';",
    "writeFileSync('src/report.mjs', `export function formatCost(cost) {",
    "  const amount = cost !== null && typeof cost === 'object' ? cost.amount : cost;",
    "  if (typeof amount !== 'number') return String(cost);",
    "  return \\`$\\${amount.toFixed(2)}\\`;",
    "}",
    "`);",
    "const t = readFileSync('test/report.test.mjs', 'utf8');",
    "if (!t.includes('object shape')) {",
    "  writeFileSync('test/report.test.mjs', t + \"\\ntest('formatCost prints object shape', () => { assert.equal(formatCost({amount:999.99,currency:'USD'}), '$999.99'); });\\n\");",
    "}",
    ""
  ].join('\n'));

  const sourceId = 'Stripe:spec';
  const sourceUrl = 'http://spec.local/spec.json';
  const specBody = JSON.stringify({ openapi: '3.0.0', paths: {} });
  await writeFile(join(repo, '.driftlock/baseline.json'), JSON.stringify({
    version: 1, updatedAt: '2026-01-01T00:00:00.000Z',
    sources: { [sourceId]: { url: sourceUrl, kind: 'spec', etag: null, hash: 'h', body: specBody, fetchedAt: '2026-01-01T00:00:00.000Z' } },
  }, null, 2));
  await writeFile(join(repo, '.driftlock/contracts.json'), JSON.stringify({ repo, capturedAt: '2026-01-01T00:00:00.000Z', filesScanned: 1, contracts: [], counts: {} }, null, 2));
  await writeFile(join(repo, '.driftlock/watch.json'), JSON.stringify([{ id: sourceId, url: sourceUrl, kind: 'spec' }], null, 2));

  const args: FixArgs = {
    repo,
    watch: [],
    baselinePath: join(repo, '.driftlock', 'baseline.json'),
    contractsPath: join(repo, '.driftlock', 'contracts.json'),
    outDir: join(repo, '.driftlock'),
    update: false,
    quiet: true,
    agent: `node ${agentPath}`,
    base: 'HEAD',
    test: 'node --test test/',
    maxRounds: 2,
    allowDirty: true,
    prepareOnly: false,
    investigation: {
      classification: 'affected',
      confidence: 'high',
      summary: 'formatCost reads amount_paid as number but provider now returns object',
      impactedFiles: ['src/report.mjs'],
      citations: ['src/report.mjs:1'],
    },
  };

  const result = await runFix(args, async () => ({ status: 200, body: specBody, etag: null }));
  assert.equal(result.code, 0);
  assert.ok(result.report);
  assert.equal(result.report.proven, true);
});
test('fix loop: agent that deletes existing test is not proven', async () => {
  const { repo, fetcher } = await makeDemoRepo();

  // Bad agent: fixes code but deletes an existing test.
  const agentPath = join(repo, 'bad-agent.mjs');
  await writeFile(agentPath, `import { readFileSync, writeFileSync } from 'node:fs';
writeFileSync('src/report.mjs', \`const ASSETS_URL = 'https://acme.zendesk.com/api/v2/it_asset_management/assets';
export function formatCost(cost) {
  const amount = cost !== null && typeof cost === 'object' ? cost.amount : cost;
  if (typeof amount !== 'number') return String(cost);
  return \\\`$\\\${amount.toFixed(2)}\\\`;
}
export async function firstAssetLine(fetchImpl = fetch) {
  const res = await fetchImpl(ASSETS_URL);
  const data = await res.json();
  return \\\`\\\${data.assets[0].asset_tag}: \\\${formatCost(data.assets[0].purchase_cost)}\\\`;
}
\`);
writeFileSync('test/report.test.mjs', \`import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCost } from '../src/report.mjs';
test('formatCost prints a numeric purchase cost', () => { assert.equal(formatCost(999.99), '$999.99'); });
test('formatCost prints the amount from the current API shape', () => { assert.equal(formatCost({amount:999.99,currency:'USD'}), '$999.99'); });
\`);
`);

  const args: FixArgs = {
    repo,
    watch: [],
    baselinePath: join(repo, '.driftlock', 'baseline.json'),
    contractsPath: join(repo, '.driftlock', 'contracts.json'),
    outDir: join(repo, '.driftlock'),
    update: false,
    quiet: true,
    agent: `node ${agentPath}`,
    base: 'HEAD',
    test: 'node --test test/',
    maxRounds: 1,
    allowDirty: true,
    prepareOnly: false,
  };

  const result = await runFix(args, fetcher);
  assert.equal(result.code, 1);
  assert.ok(result.report);
  assert.equal(result.report.proven, false);
  assert.equal(result.report.integrity.preserved, false);
  assert.ok(result.report.integrity.missingTitles.length > 0);
});
