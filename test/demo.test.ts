import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { scan } from '../src/scan.ts';
import { gatherDrift } from '../src/agent/gather.ts';
import { parseObserveArgs } from '../src/observer/args.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';

const root = resolve(import.meta.dirname, '..');

function runDemo(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--experimental-strip-types', 'src/demo.ts', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024, timeout: 120000,
  });
}

function readJson(p: string) { return JSON.parse(readFileSync(p, 'utf8')); }

test('demo success: complete workflow produces proven PR artifact', () => {
  const out = mkdtempSync(join(tmpdir(), 'inifore-demo-ok-'));
  const r = runDemo(['--scenario', 'success', '--out', out]);
  assert.equal(r.status, 0, r.stdout + '\n' + r.stderr);
  assert.match(r.stdout, /REMEDIATION PROVEN/);
  assert.match(r.stdout, /RESULT: SUCCESS \(proven\)/);
  // find run dir
  const dirs = spawnSync('ls', [out], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  assert.equal(dirs.length, 1);
  const dir = join(out, dirs[0]);
  for (const f of ['inventory.json','inventory.md','provider-change.json','impact.json','proposed.patch','verification.json','pr-preview.md','run-summary.json','index.html']) {
    assert.ok(existsSync(join(dir, f)), `missing ${f}`);
  }
  const summary = readJson(join(dir, 'run-summary.json'));
  assert.equal(summary.success, true);
  assert.equal(summary.blocked, false);
  assert.equal(summary.stages.D_E_remediation.proven, true);
  const verification = readJson(join(dir, 'verification.json'));
  assert.equal(verification.report.proven, true);
  assert.equal(verification.bounded.ok, true);
  const pr = readFileSync(join(dir, 'pr-preview.md'), 'utf8');
  assert.match(pr, /# fix:/);
  assert.match(pr, /Verification/);
  assert.doesNotMatch(pr, /BLOCKED/);
  const impact = readJson(join(dir, 'impact.json'));
  assert.ok(impact.impacts.length >= 1);
  assert.ok(impact.brief.tasks.length >= 1);
  rmSync(out, { recursive: true, force: true });
});

test('demo failure: wrong fix is blocked and not proven', () => {
  const out = mkdtempSync(join(tmpdir(), 'inifore-demo-fail-'));
  const r = runDemo(['--scenario', 'failure', '--out', out]);
  assert.equal(r.status, 0, r.stdout + '\n' + r.stderr); // exits 0 but reports blocked
  assert.match(r.stdout, /NOT PROVEN|BLOCKED/);
  const dir = join(out, spawnSync('ls', [out], { encoding: 'utf8' }).stdout.trim().split('\n')[0]);
  const summary = readJson(join(dir, 'run-summary.json'));
  assert.equal(summary.success, false);
  assert.equal(summary.blocked, true);
  assert.equal(summary.stages.D_E_remediation.proven, false);
  const pr = readFileSync(join(dir, 'pr-preview.md'), 'utf8');
  assert.match(pr, /PR BLOCKED/);
  assert.match(pr, /No PR/);
  const verification = readJson(join(dir, 'verification.json'));
  assert.equal(verification.report.proven, false);
  rmSync(out, { recursive: true, force: true });
});

test('no affected integration: drift with no matching contract/impact yields 0 impacts', async () => {
  // repo with no contracts matching the changed spec
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-noimpact-'));
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, '.driftlock'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({name:'x',type:'module',dependencies:{'@slack/web-api':'7.0.0'}}));
  writeFileSync(join(repo, 'src', 'app.mjs'), "export const x = 1;\n");
  // no contracts captured
  const driftlock = join(repo, '.driftlock');
  writeFileSync(join(driftlock, 'contracts.json'), JSON.stringify({version:1, capturedAt:new Date().toISOString(), contracts:[]}));
  writeFileSync(join(driftlock, 'baseline.json'), JSON.stringify({'http://127.0.0.1:9/spec.json': {body: JSON.stringify({openapi:'3.0.0',paths:{'/v1/charges':{get:{responses:{'200':{content:{'application/json':{schema:{type:'object',properties:{amount_paid:{type:'integer'}}}}}}}}}}})}}));
  const res = await gatherDrift(parseObserveArgs([repo, '--watch=http://127.0.0.1:9/spec.json', '--baseline', join(repo, '.driftlock', 'baseline.json')]), async () => ({ body: JSON.stringify({openapi:'3.0.0',paths:{'/v1/charges':{get:{responses:{'200':{content:{'application/json':{schema:{type:'object',properties:{amount_paid:{type:'object'}}}}}}}}}}}), status:200, headers:{}, url:'http://127.0.0.1:9/spec.json', contentType:'application/json' }) as any);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.context.impacts.length, 0);
  }
  rmSync(tmp, { recursive: true, force: true });
});

test('unknown/unresolved integration is surfaced in scan output', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-unresolved-'));
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  // unknown API-looking dependency + dynamic URL
  writeFileSync(join(repo, 'package.json'), JSON.stringify({name:'x',type:'module',dependencies:{'some-weird-api-sdk':'1.0.0'}}));
  writeFileSync(join(repo, 'src', 'app.mjs'), "const url = process.env.API_URL + '/v1/things';\nawait fetch(url);\n");
  const inv = await scan(repo);
  // unresolved/unknown signal should be present (not silently dropped)
  const hasUnknown = inv.findings.some(f => f.confidence === 'unresolved' || f.provider === 'unknown' || f.matchedOn.includes('unknown') || f.type === 'endpoint-call');
  assert.ok(hasUnknown, 'expected unresolved/unknown finding');
  rmSync(tmp, { recursive: true, force: true });
});

test('malformed provider-change fixture errors clearly', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-malformed-'));
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, '.driftlock'), { recursive: true });
  writeFileSync(join(repo, 'src', 'app.mjs'), 'export const x = 1;\n');
  writeFileSync(join(repo, '.driftlock', 'contracts.json'), JSON.stringify({version:1,capturedAt:'x',contracts:[]}));
  // malformed baseline JSON should be treated as error/no-baseline (no crash)
  writeFileSync(join(repo, '.driftlock', 'baseline.json'), '{not json');
  const res = await gatherDrift(parseObserveArgs([repo, '--watch=http://127.0.0.1:9/spec.json', '--baseline', join(repo, '.driftlock', 'baseline.json')]), async () => ({ body: 'not json', status:200, headers:{}, url:'http://127.0.0.1:9/spec.json', contentType:'application/json' }) as any);
  // malformed input must not crash; result is structured (ok with no impacts/events or an explicit error)
  assert.equal(typeof res.ok, 'boolean');
  if (res.ok) {
    // no usable diff/impacts from malformed content
    assert.equal(res.context.impacts.length, 0);
  } else {
    assert.match(res.error, /.+/);
  }
  rmSync(tmp, { recursive: true, force: true });
});

test('workspace reset/isolation: original example repo is not modified', () => {
  const before = spawnSync('git', ['status', '--porcelain', '--', 'examples/stripe-demo/repo'], { cwd: root, encoding: 'utf8' }).stdout;
  const out = mkdtempSync(join(tmpdir(), 'inifore-demo-iso-'));
  const r = runDemo(['--scenario', 'success', '--out', out]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const after = spawnSync('git', ['status', '--porcelain', '--', 'examples/stripe-demo/repo'], { cwd: root, encoding: 'utf8' }).stdout;
  assert.equal(after, before);
  rmSync(out, { recursive: true, force: true });
});

test('repeatability: two success runs both produce proven artifacts', () => {
  const out = mkdtempSync(join(tmpdir(), 'inifore-demo-repeat-'));
  const r1 = runDemo(['--scenario', 'success', '--out', out]);
  const r2 = runDemo(['--scenario', 'success', '--out', out]);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  const dirs = spawnSync('ls', [out], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  assert.equal(dirs.length, 2);
  for (const d of dirs) {
    const s = readJson(join(out, d, 'run-summary.json'));
    assert.equal(s.success, true);
    assert.equal(s.scenario, 'success');
  }
  rmSync(out, { recursive: true, force: true });
});

test('patch attempting to modify unrelated file is blocked', () => {
  const out = mkdtempSync(join(tmpdir(), 'inifore-demo-unrelated-'));
  const agent = mkdtempSync(join(tmpdir(), 'inifore-agent-'));
  const script = join(agent, 'agent.sh');
  // fix the actual bug but also touch an unrelated file
  writeFileSync(script, `#!/usr/bin/env bash
set -euo pipefail
cat >/dev/null
python3 - <<'PY'
from pathlib import Path
p = Path('src/invoice.mjs')
s = p.read_text()
old = """export function formatAmount(amountPaid) {\n  if (typeof amountPaid !== 'number') return String(amountPaid);\n  return \`$\${(amountPaid / 100).toFixed(2)}\`;\n}"""
new = """export function formatAmount(amountPaid) {\n  const cents = amountPaid !== null && typeof amountPaid === 'object' ? amountPaid.amount : amountPaid;\n  if (typeof cents !== 'number') return String(amountPaid);\n  return \`$\${(cents / 100).toFixed(2)}\`;\n}"""
if old in s: p.write_text(s.replace(old,new))
Path('UNRELATED.txt').write_text('should not be touched\\n')
print('patched with unrelated change')
PY
`);
  spawnSync('chmod', ['+x', script]);
  const r = runDemo(['--scenario', 'success', '--out', out, '--agent-cmd', `bash ${script}`]);
  assert.equal(r.status, 0, r.stdout + '\n' + r.stderr);
  const dir = join(out, spawnSync('ls', [out], { encoding: 'utf8' }).stdout.trim().split('\n')[0]);
  const summary = readJson(join(dir, 'run-summary.json'));
  const verification = readJson(join(dir, 'verification.json'));
  assert.equal(verification.bounded.ok, false);
  assert.ok(verification.bounded.unrelatedFiles.includes('UNRELATED.txt'));
  // PR must be blocked even if gates passed
  const pr = readFileSync(join(dir, 'pr-preview.md'), 'utf8');
  assert.match(pr, /PR BLOCKED/);
  assert.match(pr, /UNRELATED\.txt/);
  assert.equal(summary.blocked, true);
  rmSync(out, { recursive: true, force: true });
  rmSync(agent, { recursive: true, force: true });
});
