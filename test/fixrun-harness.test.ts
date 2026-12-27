import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runFix } from '../src/agent/fixRun.ts';
import { parseObserveArgs } from '../src/observer/args.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';

const root = resolve(import.meta.dirname, '..');

function sh(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stdout}${r.stderr}`);
}
function writeText(p: string, s: string) { writeFileSync(p, s, 'utf8'); }
function readJson(p: string) { return JSON.parse(readFileSync(p, 'utf8')); }

async function setupScenario() {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-fixrun-'));
  const repo = join(tmp, 'repo');
  const specs = join(tmp, 'specs');
  cpSync(join(root, 'examples/stripe-demo/repo'), repo, { recursive: true });
  cpSync(join(root, 'examples/stripe-demo/specs'), specs, { recursive: true });
  const oldSpec = readFileSync(join(specs, 'old.json'), 'utf8');
  const newSpec = readFileSync(join(specs, 'new.json'), 'utf8');
  sh('git', ['init'], repo);
  sh('git', ['add', '.'], repo);
  sh('git', ['-c', 'user.email=demo@driftlock.local', '-c', 'user.name=DriftLock Demo', 'commit', '-m', 'init'], repo);
  writeText(join(tmp, 'spec.json'), oldSpec);
  const port = 10000 + Math.floor(Math.random() * 20000);
  writeText(join(tmp, 'serve.mjs'), `import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\nconst server = createServer((_, res) => { res.setHeader('content-type','application/json'); res.end(readFileSync(process.argv[2])); }); server.listen(${port},'127.0.0.1'); process.on('SIGTERM', ()=>server.close(()=>process.exit(0)));\n`);
  const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'spec.json')], { stdio: 'ignore' });
  const close = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await new Promise((r) => setTimeout(r, 300));
    const driftlockDir = join(repo, '.driftlock');
    mkdirSync(driftlockDir, { recursive: true });
    const watch = `http://127.0.0.1:${port}/spec.json`;
    sh(process.execPath, ['--experimental-strip-types', 'src/cli.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/contract.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watch}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--update'], root);
    writeText(join(tmp, 'spec.json'), newSpec);
    spawnSync(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watch}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir], { cwd: root, encoding: 'utf8' });
    const base = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    return { tmp, repo, driftlockDir, base, server, watch, close };
  } catch (err) {
    close();
    throw err;
  }
}

test('runFix integration: successful remediation reaches proven and persists run state/events', async () => {
  const ctx = await setupScenario();
  try {
    const agent = join(ctx.tmp, 'fix-agent.sh');
    writeText(agent, [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'cat >/dev/null',
      "python3 - <<'PY'",
      'from pathlib import Path',
      "p = Path('src/invoice.mjs')",
      "s = p.read_text()",
      'old = """export function formatAmount(amountPaid) {\n  if (typeof amountPaid !== \'number\') return String(amountPaid);\n  return `$${(amountPaid / 100).toFixed(2)}`;\n}"""',
      'new = """export function formatAmount(amountPaid) {\n  const cents = amountPaid !== null && typeof amountPaid === \'object\' ? amountPaid.amount : amountPaid;\n  if (typeof cents !== \'number\') return String(amountPaid);\n  return `$${(cents / 100).toFixed(2)}`;\n}"""',
      'if old in s:',
      '    p.write_text(s.replace(old, new))',
      "    print('patched')",
      "t = Path('test/invoice.test.mjs')",
      "ts = t.read_text()",
      "if 'object shape' not in ts:",
      '    ts += """',
      '',
      "test('formatAmount handles object shape amount_paid', () => {",
      "  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');",
      '});',
      '',
      "test('firstInvoiceLine renders object shape amount_paid', async () => {",
      "  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: { amount: 4200, currency: 'usd' } }] }) });",
      "  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');",
      '});',
      '"""',
      '    t.write_text(ts)',
      "    print('tests added')",
      'PY',
      '',
    ].join('\n'));
    sh('chmod', ['+x', agent], ctx.tmp);
    const result = await runFix({
      ...parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
      agent: `bash ${agent}`,
      base: ctx.base,
      test: 'node --test test/invoice.test.mjs',
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
      trustAgentProof: false,
      proofMode: 'deterministic',
    }, httpFetcher);
    assert.equal(result.code, 0);
    assert.equal(result.report?.proven, true);
    assert.ok(result.runId);
    const runJson = join(ctx.repo, '.driftlock', 'runs', result.runId!, 'run.json');
    const events = join(ctx.repo, '.driftlock', 'runs', result.runId!, 'events.jsonl');
    assert.ok(existsSync(runJson));
    assert.ok(existsSync(events));
    const record = readJson(runJson);
    assert.equal(record.status, 'proven');
    assert.equal(record.stopReason, 'proven');
    const evs = readFileSync(events, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.ok(evs.some((e) => e.type === 'run.started'));
    assert.ok(evs.some((e) => e.type === 'agent.started'));
    assert.ok(evs.some((e) => e.type === 'verification.completed'));
    assert.ok(evs.some((e) => e.type === 'run.completed'));
    // existing artifact compatibility
    assert.ok(existsSync(join(ctx.driftlockDir, 'remediation.json')));
    assert.ok(existsSync(join(ctx.driftlockDir, 'trace.json')));
  } finally {
    ctx.close();
  }
});

test('runFix integration: wrong fix is blocked, never proven, and persists blocked run state', async () => {
  const ctx = await setupScenario();
  try {
    // agent that makes no meaningful change
    const agent = join(ctx.tmp, 'bad.sh');
    writeText(agent, '#!/usr/bin/env bash\nset -euo pipefail\ncat >/dev/null\nexit 0\n');
    sh('chmod', ['+x', agent], ctx.tmp);
    const result = await runFix({
      ...parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
      agent: `bash ${agent}`,
      base: ctx.base,
      test: 'node --test test/invoice.test.mjs',
      maxRounds: 1,
      allowDirty: true,
      prepareOnly: false,
      trustAgentProof: false,
      proofMode: 'deterministic',
    }, httpFetcher);
    assert.equal(result.code, 1);
    assert.equal(result.report?.proven, false);
    assert.equal(result.report?.needsHumanReview, true);
    const record = readJson(join(ctx.repo, '.driftlock', 'runs', result.runId!, 'run.json'));
    assert.equal(record.status, 'blocked');
    assert.notEqual(record.status, 'proven');
    const evs = readFileSync(join(ctx.repo, '.driftlock', 'runs', result.runId!, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.ok(evs.some((e: any) => e.type === 'run.blocked'));
    assert.ok(!evs.some((e: any) => e.type === 'run.completed' && e.status === 'proven'));
  } finally {
    ctx.close();
  }
});

test('runFix integration: cancellation produces cancelled terminal state', async () => {
  const ctx = await setupScenario();
  try {
    const ac = new AbortController();
    ac.abort(); // cancel before start
    const result = await runFix({
      ...parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
      agent: `bash ${join(root, 'examples/stripe-demo/fix-agent.sh')}`,
      base: ctx.base,
      test: 'node --test test/invoice.test.mjs',
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
      trustAgentProof: false,
      proofMode: 'deterministic',
      signal: ac.signal,
    }, httpFetcher);
    assert.notEqual(result.report?.proven, true);
    const record = readJson(join(ctx.repo, '.driftlock', 'runs', result.runId!, 'run.json'));
    assert.equal(record.status, 'cancelled');
    assert.ok(record.endedAt);
    const evs = readFileSync(join(ctx.repo, '.driftlock', 'runs', result.runId!, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.ok(evs.some((e: any) => e.type === 'run.cancelled'));
  } finally {
    ctx.close();
  }
});
