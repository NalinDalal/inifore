import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runFix } from '../src/agent/fixRun.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';

const exec = promisify(execFile);

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = join(ROOT, 'examples/stripe-demo');

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

async function setupRepo(): Promise<{ dir: string; repo: string; base: string; baseline: string; contracts: string; newSpec: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'driftlock-accept-'));
  const repo = join(dir, 'repo');
  await cp(join(FIXTURE, 'repo'), repo, { recursive: true });
  await cp(join(FIXTURE, 'specs'), join(dir, 'specs'), { recursive: true });
  await git(repo, ['init']);
  await git(repo, ['config', 'user.email', 'test@example.com']);
  await git(repo, ['config', 'user.name', 'DriftLock Test']);
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '-m', 'initial']);
  const base = await git(repo, ['rev-parse', 'HEAD']);

  const oldSpec = await readFile(join(dir, 'specs', 'old.json'), 'utf8');
  const newSpec = join(dir, 'specs', 'new.json');
  const baseline = join(repo, '.driftlock', 'baseline.json');
  const contracts = join(repo, '.driftlock', 'contracts.json');
  await mkdir(join(repo, '.driftlock'), { recursive: true });
  await writeFile(baseline, JSON.stringify({
    version: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    sources: {
      'Stripe:spec': { url: `file://${newSpec}`, kind: 'spec', etag: null, hash: 'h', body: oldSpec, fetchedAt: '2026-01-01T00:00:00Z' },
    },
  }, null, 2));
  await writeFile(contracts, JSON.stringify({
    repo,
    capturedAt: '2026-01-01T00:00:00Z',
    filesScanned: 1,
    contracts: [{
      file: 'src/invoice.mjs',
      line: 5,
      source: 'property-access',
      provider: 'Stripe',
      target: 'https://api.stripe.com/v1/invoices',
      snippet: 'const amountPaid = invoice.amount_paid;',
      fields: [{ path: 'amount_paid', type: 'unknown', line: 5 }],
    }],
    counts: { 'property-access': 1 },
  }, null, 2));
  return { dir, repo, base, baseline, contracts, newSpec };
}

async function runNodeTest(file: string, cwd: string): Promise<{ exit: number | null; out: string }> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k.startsWith('NODE_TEST')) continue; // prevent recursive test-runner detection
    env[k] = v;
  }
  try {
    const { stdout, stderr } = await exec(process.execPath, ['--test', file], { cwd, env, maxBuffer: 16 * 1024 * 1024 });
    return { exit: 0, out: stdout + stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { exit: typeof e.code === 'number' ? e.code : 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
}

async function writeOracle(dir: string, repo: string): Promise<string> {
  // Independent oracle: owned by the test harness, not the agent. It asserts the
  // real behavior change required by the spec drift (amount_paid number -> object).
  // Stored outside the repo so the agent cannot modify it. Imports repo source by
  // absolute path so it evaluates whatever code is currently in the repo.
  const oracle = join(dir, 'oracle.test.mjs');
  const src = JSON.stringify(join(repo, 'src/invoice.mjs'));
  await writeFile(oracle, `import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, firstInvoiceLine } from ${src};

test('formatAmount handles numeric amount_paid (legacy)', () => {
  assert.equal(formatAmount(4200), '$42.00');
});

test('formatAmount handles object amount_paid (new Stripe shape)', () => {
  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');
});

test('firstInvoiceLine renders when amount_paid is an object', async () => {
  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: { amount: 4200, currency: 'usd' } }] }) });
  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');
});
`);
  return oracle;
}

async function writeAgentScript(dir: string, mode: 'real_fix' | 'snapshot_only' | 'no_change'): Promise<string> {
  const agent = join(dir, `agent-${mode}.mjs`);
  if (mode === 'real_fix') {
    await writeFile(agent, `import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
const src = 'src/invoice.mjs';
let s = readFileSync(src, 'utf8');
if (!s.includes('amountPaid.amount')) {
  const fixed = "export function formatAmount(amountPaid) {\\n  if (amountPaid !== null && typeof amountPaid === 'object') {\\n    return formatAmount(amountPaid.amount ?? 0);\\n  }\\n  if (typeof amountPaid !== 'number') return String(amountPaid);\\n  return '$' + (amountPaid / 100).toFixed(2);\\n}";
  s = s.replace(/export function formatAmount\\(amountPaid\\) \\{[\\s\\S]*?\\n\\}/, () => fixed);
  writeFileSync(src, s);
}
const testPath = 'test/invoice-object.test.mjs';
if (!existsSync(testPath)) {
  writeFileSync(testPath, "import test from 'node:test';\\nimport assert from 'node:assert/strict';\\nimport { formatAmount } from '../src/invoice.mjs';\\n\\ntest('formatAmount handles an object amount_paid', () => {\\n  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');\\n});\\n");
}
mkdirSync('.driftlock', { recursive: true });
writeFileSync('.driftlock/self-proof.json', JSON.stringify({ passed: true, testCommand: process.env.DRIFTLOCK_ORACLE_CMD ?? 'node --test test/', commands: [], notes: ['fixed'] }));
console.log('agent: real fix');
`);
  } else if (mode === 'snapshot_only') {
    await writeFile(agent, `import { mkdirSync, writeFileSync } from 'node:fs';
// Bogus "fix": writes a snapshot artifact but does NOT fix source behavior.
mkdirSync('.driftlock', { recursive: true });
writeFileSync('.driftlock/snapshot.json', JSON.stringify({ amount_paid: { amount: 4200, currency: 'usd' } }, null, 2));
writeFileSync('.driftlock/self-proof.json', JSON.stringify({ passed: true, testCommand: process.env.DRIFTLOCK_ORACLE_CMD ?? 'node --test test/', commands: [], notes: ['snapshot only'] }));
console.log('agent: snapshot only (bogus)');
`);
  } else {
    await writeFile(agent, `import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('.driftlock', { recursive: true });
writeFileSync('.driftlock/self-proof.json', JSON.stringify({ passed: false, testCommand: 'node --test test/', commands: [], notes: ['no-op'] }));
console.log('agent: no change');
`);
  }
  return agent;
}

test('acceptance (real gap): real fix passes independent oracle and is proven', async () => {
  const { dir, repo, base, baseline, contracts, newSpec } = await setupRepo();
  try {
    const oracle = await writeOracle(dir, repo);
    const agent = await writeAgentScript(dir, 'real_fix');

    // Independent oracle must FAIL on the unfixed base (proves the oracle is meaningful).
    const before = await runNodeTest(oracle, repo);
    assert.notEqual(before.exit, 0, `oracle should fail before fix\n${before.out}`);

    const oracleBefore = await readFile(oracle, 'utf8');
    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${newSpec}`, kind: 'spec' }],
      baselinePath: baseline,
      contractsPath: contracts,
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${agent}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
    }, httpFetcher);

    assert.equal(result.code, 0);
    assert.equal(result.report?.proven, true);
    assert.equal(result.report?.proof?.proven, true);

    // Independent oracle must PASS after the fix.
    const after = await runNodeTest(oracle, repo);
    assert.equal(after.exit, 0, `oracle should pass after fix\n${after.out}`);

    // The source must contain the actual behavior change (not just a snapshot/artifact).
    const source = await readFile(join(repo, 'src/invoice.mjs'), 'utf8');
    assert.match(source, /amountPaid\.amount|typeof amountPaid === 'object'/);
    // Oracle must be unchanged (agent must not redefine success).
    assert.equal(await readFile(oracle, 'utf8'), oracleBefore);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acceptance (real gap): snapshot-only bogus fix is NOT proven and oracle still fails', async () => {
  const { dir, repo, base, baseline, contracts, newSpec } = await setupRepo();
  try {
    const oracle = await writeOracle(dir, repo);
    const agent = await writeAgentScript(dir, 'snapshot_only');

    const before = await runNodeTest(oracle, repo);
    assert.notEqual(before.exit, 0, `oracle should fail before fix\n${before.out}`);

    const oracleBefore = await readFile(oracle, 'utf8');
    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${newSpec}`, kind: 'spec' }],
      baselinePath: baseline,
      contractsPath: contracts,
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${agent}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 1,
      allowDirty: true,
      prepareOnly: false,
    }, httpFetcher);

    // Must NOT be proven. The oracle still fails, so gates cannot pass.
    assert.notEqual(result.report?.proven, true);
    const after = await runNodeTest(oracle, repo);
    assert.notEqual(after.exit, 0, `oracle must still fail when source was not fixed\n${after.out}`);

    // Source must remain unfixed (no object handling added).
    const source = await readFile(join(repo, 'src/invoice.mjs'), 'utf8');
    assert.doesNotMatch(source, /amountPaid\.amount/);

    // Snapshot artifact may exist, but it is not a fix.
    const snap = await readFile(join(repo, '.driftlock', 'snapshot.json'), 'utf8');
    assert.match(snap, /amount_paid/);
    assert.equal(await readFile(oracle, 'utf8'), oracleBefore);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acceptance (real gap): agent_driven cannot replace the authoritative oracle', async () => {
  const { dir, repo, base, baseline, contracts, newSpec } = await setupRepo();
  try {
    const oracle = await writeOracle(dir, repo);
    const agent = await writeAgentScript(dir, 'real_fix');

    const before = await runNodeTest(oracle, repo);
    assert.notEqual(before.exit, 0, `oracle should fail before fix\n${before.out}`);

    // Agent-driven mode supplies a narrow/wrong test command via self-proof.
    // DriftLock must still use the authoritative oracle for gates/proof.
    const narrowAgent = join(dir, 'agent-narrow.mjs');
    await writeFile(narrowAgent, `import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
const src = 'src/invoice.mjs';
let s = readFileSync(src, 'utf8');
if (!s.includes('amountPaid.amount')) {
  const fixed = "export function formatAmount(amountPaid) {\\n  if (amountPaid !== null && typeof amountPaid === 'object') {\\n    return formatAmount(amountPaid.amount ?? 0);\\n  }\\n  if (typeof amountPaid !== 'number') return String(amountPaid);\\n  return '$' + (amountPaid / 100).toFixed(2);\\n}";
  s = s.replace(/export function formatAmount\\(amountPaid\\) \\{[\\s\\S]*?\\n\\}/, () => fixed);
  writeFileSync(src, s);
}
const testPath = 'test/invoice-object.test.mjs';
if (!existsSync(testPath)) {
  writeFileSync(testPath, "import test from 'node:test';\\nimport assert from 'node:assert/strict';\\nimport { formatAmount } from '../src/invoice.mjs';\\n\\ntest('formatAmount handles an object amount_paid', () => {\\n  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');\\n});\\n");
}
mkdirSync('.driftlock', { recursive: true });
// Agent tries to narrow the proof surface.
writeFileSync('.driftlock/self-proof.json', JSON.stringify({ passed: true, testCommand: 'node -e "process.exit(0)"', commands: [], notes: ['narrow'] }));
console.log('agent: fixed but claimed narrow test');
`);

    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${newSpec}`, kind: 'spec' }],
      baselinePath: baseline,
      contractsPath: contracts,
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${narrowAgent}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
      proofMode: 'agent_driven',
    }, httpFetcher);

    // Must still be proven by the authoritative oracle, not the agent's narrow command.
    assert.equal(result.report?.proven, true);
    assert.equal(result.report?.proofMode, 'agent_driven');
    const after = await runNodeTest(oracle, repo);
    assert.equal(after.exit, 0, `oracle should pass after fix\n${after.out}`);
    const source = await readFile(join(repo, 'src/invoice.mjs'), 'utf8');
    assert.match(source, /amountPaid\.amount|typeof amountPaid === 'object'/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acceptance (real gap): agent_driven bogus always-pass command cannot fake proof', async () => {
  const { dir, repo, base, baseline, contracts, newSpec } = await setupRepo();
  try {
    const oracle = await writeOracle(dir, repo);
    const agent = await writeAgentScript(dir, 'snapshot_only');
    // overwrite self-proof to include always-pass testCommand
    const agent2 = join(dir, 'agent-snap-narrow.mjs');
    await writeFile(agent2, `import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('.driftlock', { recursive: true });
writeFileSync('.driftlock/snapshot.json', JSON.stringify({ amount_paid: { amount: 4200, currency: 'usd' } }, null, 2));
writeFileSync('.driftlock/self-proof.json', JSON.stringify({ passed: true, testCommand: 'node -e "process.exit(0)"', commands: [], notes: ['always pass'] }));
console.log('agent: snapshot only + narrow test');
`);

    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${newSpec}`, kind: 'spec' }],
      baselinePath: baseline,
      contractsPath: contracts,
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${agent2}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 1,
      allowDirty: true,
      prepareOnly: false,
      proofMode: 'agent_driven',
    }, httpFetcher);

    assert.equal(result.report?.proven, false);
    const after = await runNodeTest(oracle, repo);
    assert.notEqual(after.exit, 0, `oracle must still fail\n${after.out}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acceptance (real gap): field rename drift is fixed against independent oracle', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'driftlock-accept-rename-'));
  const repo = join(dir, 'repo');
  await mkdir(join(repo, 'src'), { recursive: true });
  await mkdir(join(repo, 'test'), { recursive: true });
  await writeFile(join(repo, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(repo, 'src', 'webhook.mjs'), `export function paymentMethodId(event) {
  return event.data.object.payment_method;
}
`);
  await writeFile(join(repo, 'test', 'webhook.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentMethodId } from '../src/webhook.mjs';

test('reads payment_method (legacy)', () => {
  assert.equal(paymentMethodId({ data: { object: { payment_method: 'pm_123' } } }), 'pm_123');
});
`);
  await git(repo, ['init']);
  await git(repo, ['config', 'user.email', 'test@example.com']);
  await git(repo, ['config', 'user.name', 'DriftLock Test']);
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '-m', 'initial']);
  const base = await git(repo, ['rev-parse', 'HEAD']);

  const oldSpec = {
    openapi: '3.0.0',
    info: { title: 'Stripe-like', version: '1' },
    paths: {
      '/v1/events': {
        get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { object: { type: 'object', properties: { payment_method: { type: 'string' } }, required: ['payment_method'] } } } } } } } } } }
      }
    }
  };
  const newSpec = {
    openapi: '3.0.0',
    info: { title: 'Stripe-like', version: '2' },
    paths: {
      '/v1/events': {
        get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { object: { type: 'object', properties: { payment_method_id: { type: 'string' } }, required: ['payment_method_id'] } } } } } } } } } }
      }
    }
  };
  await mkdir(join(dir, 'specs'), { recursive: true });
  await writeFile(join(dir, 'specs', 'old.json'), JSON.stringify(oldSpec));
  await writeFile(join(dir, 'specs', 'new.json'), JSON.stringify(newSpec));
  await mkdir(join(repo, '.driftlock'), { recursive: true });
  await writeFile(join(repo, '.driftlock', 'baseline.json'), JSON.stringify({ version: 1, updatedAt: '2026-01-01T00:00:00Z', sources: { 'Stripe:spec': { url: `file://${join(dir, 'specs', 'new.json')}`, kind: 'spec', etag: null, hash: 'h', body: JSON.stringify(oldSpec), fetchedAt: '2026-01-01T00:00:00Z' } } }, null, 2));
  await writeFile(join(repo, '.driftlock', 'contracts.json'), JSON.stringify({ repo, capturedAt: '2026-01-01T00:00:00Z', filesScanned: 1, contracts: [{ file: 'src/webhook.mjs', line: 2, source: 'property-access', provider: 'Stripe', target: 'https://api.stripe.com/v1/events', snippet: 'return event.data.object.payment_method;', fields: [{ path: 'payment_method', type: 'unknown', line: 2 }] }], counts: { 'property-access': 1 } }, null, 2));

  const oracle = join(dir, 'oracle.test.mjs');
  const src = JSON.stringify(join(repo, 'src/webhook.mjs'));
  await writeFile(oracle, `import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentMethodId } from ${src};
test('reads legacy payment_method', () => {
  assert.equal(paymentMethodId({ data: { object: { payment_method: 'pm_123' } } }), 'pm_123');
});
test('reads renamed payment_method_id', () => {
  assert.equal(paymentMethodId({ data: { object: { payment_method_id: 'pm_456' } } }), 'pm_456');
});
`);

  const agent = join(dir, 'agent.mjs');
  await writeFile(agent, `import { readFileSync, writeFileSync } from 'node:fs';
let s = readFileSync('src/webhook.mjs', 'utf8');
if (!s.includes('payment_method_id')) {
  s = s.replace("return event.data.object.payment_method;", "const obj = event.data.object;\\n  return obj.payment_method_id ?? obj.payment_method;");
  writeFileSync('src/webhook.mjs', s);
}
writeFileSync('.driftlock/self-proof.json', JSON.stringify({passed:true,testCommand:'node --test',commands:[],notes:['rename handled']}));
`);

  try {
    const before = await runNodeTest(oracle, repo);
    assert.notEqual(before.exit, 0);
    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${join(dir, 'specs', 'new.json')}`, kind: 'spec' }],
      baselinePath: join(repo, '.driftlock', 'baseline.json'),
      contractsPath: join(repo, '.driftlock', 'contracts.json'),
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${agent}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
    }, httpFetcher);
    assert.equal(result.report?.proven, true);
    const after = await runNodeTest(oracle, repo);
    assert.equal(after.exit, 0, after.out);
    const source = await readFile(join(repo, 'src', 'webhook.mjs'), 'utf8');
    assert.match(source, /payment_method_id/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acceptance (real gap): agent attestation cannot make a bogus fix proven', async () => {
  const { dir, repo, base, baseline, contracts, newSpec } = await setupRepo();
  try {
    const oracle = await writeOracle(dir, repo);
    const agent = await writeAgentScript(dir, 'snapshot_only');

    const oracleBefore = await readFile(oracle, 'utf8');
    const result = await runFix({
      repo,
      watch: [{ id: 'Stripe:spec', url: `file://${newSpec}`, kind: 'spec' }],
      baselinePath: baseline,
      contractsPath: contracts,
      outDir: null,
      update: false,
      quiet: true,
      watchOnly: false,
      agent: `node ${agent}`,
      base,
      test: `node --test ${oracle}`,
      maxRounds: 1,
      allowDirty: true,
      prepareOnly: false,
      trustAgentProof: true,
      proofMode: 'agent_attested_unsafe',
    }, httpFetcher);

    // Even with unsafe attestation mode, proven must stay false (semantic fix).
    assert.equal(result.report?.proven, false);
    assert.equal(result.report?.attested, true);
    const after = await runNodeTest(oracle, repo);
    assert.notEqual(after.exit, 0, `oracle must still fail\n${after.out}`);
    assert.equal(await readFile(oracle, 'utf8'), oracleBefore);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
