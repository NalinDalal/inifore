#!/usr/bin/env node
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tmp = process.env.DRIFTLOCK_DEMO_DIR || '/tmp/driftlock-stripe-demo';
const agent = process.argv.find((a) => a.startsWith('--agent='))?.slice(8) || null;
const repoSrc = join(root, 'examples/stripe-demo/repo');
const specs = join(root, 'examples/stripe-demo/specs');

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
cpSync(repoSrc, join(tmp, 'repo'), { recursive: true });
cpSync(specs, join(tmp, 'specs'), { recursive: true });

const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const cap = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  return { status: r.status ?? 1, out: (r.stdout || '') + (r.stderr || '') };
};

run('git', ['init'], join(tmp, 'repo'));
run('git', ['add', '.'], join(tmp, 'repo'));
run('git', ['-c', 'user.email=demo@driftlock.local', '-c', 'user.name=DriftLock Demo', 'commit', '-m', 'init'], join(tmp, 'repo'));

// Serve spec in a child process so spawnSync calls don't block it.
writeFileSync(join(tmp, 'spec.json'), readFileSync(join(tmp, 'specs/old.json')));
writeFileSync(join(tmp, 'serve.mjs'), "import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\ncreateServer((_, res) => { res.setHeader('content-type','application/json'); res.end(readFileSync(process.argv[2])); }).listen(8899,'127.0.0.1');\n");
const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'spec.json')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 300));
console.log('serving spec on http://127.0.0.1:8899/spec.json');

const repo = join(tmp, 'repo');
run('node', ['--experimental-strip-types', 'src/cli.ts', repo, '--out', join(repo, '.driftlock')]);
run('node', ['--experimental-strip-types', 'src/contract.ts', repo, '--out', join(repo, '.driftlock')]);
run('node', ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=http://127.0.0.1:8899/spec.json', '--watch-only', '--baseline', join(repo, '.driftlock/baseline.json'), '--update']);

console.log('\n=== swapping provider spec (old -> new) ===\n');
writeFileSync(join(tmp, 'spec.json'), readFileSync(join(tmp, 'specs/new.json')));
{
  const r = spawnSync('node', ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=http://127.0.0.1:8899/spec.json', '--watch-only', '--baseline', join(repo, '.driftlock/baseline.json'), '--out', join(repo, '.driftlock')], { cwd: root, encoding: 'utf8', stdio: 'inherit' });
  if (r.status !== 0 && r.status !== 1) process.exit(r.status ?? 1); // exit 1 = breaking drift found (expected)
}
run('node', ['--experimental-strip-types', 'src/brief.ts', repo, '--watch=http://127.0.0.1:8899/spec.json', '--watch-only', '--baseline', join(repo, '.driftlock/baseline.json'), '--out', join(repo, '.driftlock')]);

const agentCmd = agent || `bash ${join(tmp, 'fix-agent.sh')}`;
if (!agent) {
  const py = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'cat >/dev/null',
    "python3 - <<'PY'",
    "from pathlib import Path",
    "p = Path('src/invoice.mjs')",
    "s = p.read_text()",
    "old = \"\"\"export function formatAmount(amountPaid) {\\n  if (typeof amountPaid !== 'number') return String(amountPaid);\\n  return `$${(amountPaid / 100).toFixed(2)}`;\\n}\"\"\"",
    "new = \"\"\"export function formatAmount(amountPaid) {\\n  const cents = amountPaid !== null && typeof amountPaid === 'object' ? amountPaid.amount : amountPaid;\\n  if (typeof cents !== 'number') return String(amountPaid);\\n  return `$${(cents / 100).toFixed(2)}`;\\n}\"\"\"",
    "if old in s:",
    "    p.write_text(s.replace(old, new))",
    "    print('patched')",
    "t = Path('test/invoice.test.mjs')",
    "ts = t.read_text()",
    "if 'object shape' not in ts:",
    "    ts += \"\"\"",
    "",
    "test('formatAmount handles object shape amount_paid', () => {",
    "  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');",
    "});",
    "",
    "test('firstInvoiceLine renders object shape amount_paid', async () => {",
    "  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: { amount: 4200, currency: 'usd' } }] }) });",
    "  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');",
    "});",
    "\"\"\"",
    "    t.write_text(ts)",
    "    print('tests added')",
    'PY',
  ].join('\n');
  writeFileSync(join(tmp, 'fix-agent.sh'), py);
  run('chmod', ['+x', join(tmp, 'fix-agent.sh')]);
  console.log('\nUsing scripted demo agent (deterministic). Pass --agent="opencode run -m <model>" for real agent.\n');
} else {
  console.log(`\nUsing real agent: ${agentCmd}\n`);
}

const base = cap('git', ['rev-parse', 'HEAD'], repo).out.trim();
run('node', ['--experimental-strip-types', 'src/fix.ts', repo, '--watch=http://127.0.0.1:8899/spec.json', '--watch-only', '--baseline', join(repo, '.driftlock/baseline.json'), '--agent', agentCmd, '--base', base, '--test', 'node --test test/invoice.test.mjs', '--allow-dirty']);
run('node', ['--experimental-strip-types', 'src/pr.ts', repo, '--base', base]);

const art = join(root, 'examples/stripe-demo/artifacts');
mkdirSync(art, { recursive: true });
for (const name of ['drift.json', 'brief.md', 'brief.json', 'packet.md', 'remediation.json', 'pr.md', 'report.md']) {
  const p = join(repo, '.driftlock', name);
  if (existsSync(p)) cpSync(p, join(art, name));
}
server.kill('SIGTERM');
console.log(`\nArtifacts copied to ${art}`);
console.log('Done.');
