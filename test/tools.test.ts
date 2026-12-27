import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createToolRuntime } from '../src/agent/tools/index.ts';
import type { ToolCall, ToolContext, ToolEvent } from '../src/agent/tools/index.ts';
import { runAgentToolLoop } from '../src/agent/agentLoop.ts';
import { runFix } from '../src/agent/fixRun.ts';
import { parseObserveArgs } from '../src/observer/args.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';

const root = resolve(import.meta.dirname, '..');

function sh(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stdout}${r.stderr}`);
}
function writeText(p: string, s: string) { writeFileSync(p, s, 'utf8'); }

function makeMiniRepo() {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-tools-'));
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, 'test'), { recursive: true });
  writeText(join(repo, 'src', 'a.mjs'), "export const greet = (name) => 'hello ' + name;\nexport const twice = (x) => x * 2;\n");
  writeText(join(repo, 'test', 'a.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greet } from '../src/a.mjs';\n\ntest('greet', () => { assert.equal(greet('world'), 'hello world'); });\n");
  sh('git', ['init'], repo);
  sh('git', ['add', '.'], repo);
  sh('git', ['-c', 'user.email=t@t.local', '-c', 'user.name=t', 'commit', '-m', 'init'], repo);
  return { tmp, repo };
}

function runtimeFor(repo: string, over: Partial<ToolContext> = {}) {
  const events: ToolEvent[] = [];
  const rt = createToolRuntime({
    repo,
    testCommand: 'node --test test/a.test.mjs',
    onToolEvent: (e) => { events.push(e); },
    ...over,
  });
  return { rt, events };
}

test('registry: defaults registered once, dupes rejected, definitions listed', () => {
  const { rt } = runtimeFor('/tmp');
  const names = rt.registry.list().map((d) => d.name);
  assert.deepEqual(names, ['apply_patch', 'git_diff', 'read_file', 'run_gates', 'run_tests', 'search_repo']);
  assert.throws(() => rt.registry.register(rt.registry.get('read_file') as never), /already registered/);
  const apply = rt.registry.list().find((d) => d.name === 'apply_patch');
  assert.deepEqual(Object.keys(apply?.input.fields ?? {}).sort(), ['newString', 'oldString', 'path', 'replaceAll']);
  assert.equal(apply?.concurrency, 'sequential');
});

test('validation: missing/wrong-type/unknown fields fail as results, not throws', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const missing = await rt.execute({ name: 'read_file', input: {} });
  assert.equal(missing.ok, false);
  assert.equal(missing.error?.code, 'validation');
  const wrongType = await rt.execute({ name: 'read_file', input: { path: 42 } as unknown as Record<string, unknown> });
  assert.equal(wrongType.ok, false);
  assert.equal(wrongType.error?.code, 'validation');
  const unknownField = await rt.execute({ name: 'read_file', input: { path: 'src/a.mjs', bogus: 1 } });
  assert.equal(unknownField.ok, false);
  assert.match(unknownField.error?.message ?? '', /unknown input field/);
  const unknownTool = await rt.execute({ name: 'nope_tool', input: {} });
  assert.equal(unknownTool.ok, false);
  assert.equal(unknownTool.error?.code, 'unknown_tool');
});

test('policy: confinement, denied dirs, write allowlist, symlink escape', async () => {
  const { tmp, repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const escape = await rt.execute({ name: 'read_file', input: { path: '../outside.txt' } });
  assert.equal(escape.ok, false);
  assert.equal(escape.error?.code, 'policy');

  const driftWrite = await rt.execute({ name: 'apply_patch', input: { path: '.driftlock/x.txt', oldString: 'a', newString: 'b' } });
  assert.equal(driftWrite.ok, false);
  assert.equal(driftWrite.error?.code, 'policy');

  const restricted = runtimeFor(repo, { policy: { allowedWritePaths: ['src/'] } }).rt;
  const deniedWrite = await restricted.execute({ name: 'apply_patch', input: { path: 'test/a.test.mjs', oldString: 'greet', newString: 'hi' } });
  assert.equal(deniedWrite.ok, false);
  assert.equal(deniedWrite.error?.code, 'policy');

  const noWrites = runtimeFor(repo, { policy: { allowWrites: false } }).rt;
  const blockedWrite = await noWrites.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'twice', newString: 'duo' } });
  assert.equal(blockedWrite.ok, false);
  assert.equal(blockedWrite.error?.code, 'policy');

  writeText(join(tmp, 'secret.txt'), 'outside');
  symlinkSync(join(tmp, 'secret.txt'), join(repo, 'link.txt'));
  const viaLink = await rt.execute({ name: 'read_file', input: { path: 'link.txt' } });
  assert.equal(viaLink.ok, false);
  assert.equal(viaLink.error?.code, 'policy');
});

test('read_file: slice with offset/limit and directory listing', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const slice = await rt.execute({ name: 'read_file', input: { path: 'src/a.mjs', offset: 2, limit: 1 } });
  assert.equal(slice.ok, true);
  assert.match(slice.output, /^2: export const twice/);
  const dir = await rt.execute({ name: 'read_file', input: { path: 'src' } });
  assert.equal(dir.ok, true);
  assert.match(dir.output, /a\.mjs/);
  const missing = await rt.execute({ name: 'read_file', input: { path: 'src/nope.mjs' } });
  assert.equal(missing.ok, false);
  assert.equal(missing.error?.code, 'not_found');
});

test('search_repo: literal, regex, invalid regex, cap', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const lit = await rt.execute({ name: 'search_repo', input: { query: 'twice' } });
  assert.equal(lit.ok, true);
  assert.match(lit.output, /src\/a\.mjs:2:/);
  const rx = await rt.execute({ name: 'search_repo', input: { query: 'hell.', regex: true } });
  assert.equal(rx.ok, true);
  assert.match(rx.output, /hello/);
  const bad = await rt.execute({ name: 'search_repo', input: { query: '[', regex: true } });
  assert.equal(bad.ok, false);
  assert.equal(bad.error?.code, 'invalid_regex');
  const capped = await rt.execute({ name: 'search_repo', input: { query: 'export', maxResults: 1 } });
  assert.equal(capped.ok, true);
  const data = capped.data as { total: number; truncated: boolean };
  assert.equal(data.total, 1);
  assert.equal(data.truncated, true);
});

test('apply_patch: exact-once edit with diff, ambiguity, replaceAll, not-found', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const ok = await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: "export const twice = (x) => x * 2;", newString: "export const twice = (x) => x + x;" } });
  assert.equal(ok.ok, true);
  assert.match(ok.output, /\+export const twice = \(x\) => x \+ x;/);
  const reread = await rt.execute({ name: 'read_file', input: { path: 'src/a.mjs' } });
  assert.match(reread.output, /x \+ x/);

  const amb = await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'export const', newString: 'export let' } });
  assert.equal(amb.ok, false);
  assert.equal(amb.error?.code, 'ambiguous');

  const all = await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'export const', newString: 'export let', replaceAll: true } });
  assert.equal(all.ok, true);
  assert.equal((all.data as { replacements: number }).replacements, 2);

  const nf = await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'not present at all', newString: 'x' } });
  assert.equal(nf.ok, false);
  assert.equal(nf.error?.code, 'not_found');

  const same = await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'export let greet', newString: 'export let greet' } });
  assert.equal(same.ok, false);
  assert.equal(same.error?.code, 'validation');
});

test('git_diff: clean then dirty', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const clean = await rt.execute({ name: 'git_diff', input: {} });
  assert.equal(clean.ok, true);
  assert.equal(clean.output, '(no diff)');
  await rt.execute({ name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'x * 2', newString: 'x + x' } });
  const dirty = await rt.execute({ name: 'git_diff', input: {} });
  assert.equal(dirty.ok, true);
  assert.match(dirty.output, /x \+ x/);
  assert.ok(((dirty.data as { changedFiles: string[] }).changedFiles).includes('src/a.mjs'));
});

test('run_tests: configured command only, pass data, timeout', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const pass = await rt.execute({ name: 'run_tests', input: {} });
  assert.equal(pass.ok, true);
  assert.equal((pass.data as { passed: boolean }).passed, true);

  const denied = await rt.execute({ name: 'run_tests', input: { command: 'echo pwned' } });
  assert.equal(denied.ok, false);
  assert.equal(denied.error?.code, 'policy');

  const slow = runtimeFor(repo, { testCommand: 'node -e "setTimeout(()=>{},3000)"' }).rt;
  const timed = await slow.execute({ name: 'run_tests', input: { timeoutMs: 150 } });
  assert.equal(timed.ok, false);
  assert.equal(timed.timedOut, true);
});

test('run_gates: requires context; returns proof report without deciding run', async () => {
  const { repo } = makeMiniRepo();
  const bare = runtimeFor(repo).rt;
  const noCtx = await bare.execute({ name: 'run_gates', input: {} });
  assert.equal(noCtx.ok, false);
  assert.equal(noCtx.error?.code, 'policy');
});

test('batch: parallel reads + sequential barrier preserves order and visibility', async () => {
  const { repo } = makeMiniRepo();
  const { rt, events } = runtimeFor(repo);
  const calls: ToolCall[] = [
    { name: 'read_file', input: { path: 'src/a.mjs' } },
    { name: 'apply_patch', input: { path: 'src/a.mjs', oldString: 'hello ', newString: 'hi ' } },
    { name: 'read_file', input: { path: 'src/a.mjs' } },
  ];
  const results = await rt.executeBatch(calls);
  assert.deepEqual(results.map((r) => r.name), ['read_file', 'apply_patch', 'read_file']);
  assert.ok(results.every((r) => r.ok));
  assert.match((results[2] as NonNullable<(typeof results)[number]>).output, /hi /);
  const patchDone = events.findIndex((e) => e.type === 'tool.completed' && e.name === 'apply_patch');
  const secondReadStart = events.findIndex((e, i) => i > patchDone && e.type === 'tool.started' && e.name === 'read_file');
  assert.ok(patchDone >= 0 && secondReadStart > patchDone, 'sequential edit must complete before the following read starts');
});

test('agent loop: steps see prior results; stops on null and at maxSteps', async () => {
  const { repo } = makeMiniRepo();
  const { rt } = runtimeFor(repo);
  const seen: number[] = [];
  let stepNo = 0;
  const loop = await runAgentToolLoop({
    runtime: rt,
    maxSteps: 5,
    step: async (ctx) => {
      seen.push(ctx.results.length);
      stepNo += 1;
      if (stepNo === 1) return [{ name: 'search_repo', input: { query: 'twice' } }];
      if (stepNo === 2) return [{ name: 'read_file', input: { path: 'src/a.mjs' } }];
      return null;
    },
  });
  assert.equal(loop.stoppedReason, 'no_more_calls');
  assert.equal(loop.results.length, 2);
  assert.ok(loop.results.every((r) => r.ok));
  assert.deepEqual(seen, [0, 1, 2]);

  const capped = await runAgentToolLoop({
    runtime: rt,
    maxSteps: 2,
    step: async () => [{ name: 'read_file', input: { path: 'src/a.mjs' } }],
  });
  assert.equal(capped.stoppedReason, 'max_steps');
  assert.equal(capped.results.length, 2);
});

// --- fixRun integration: structured executor drives inspect -> edit -> verify ---

const OLD_FN = "export function formatAmount(amountPaid) {\n  if (typeof amountPaid !== 'number') return String(amountPaid);\n  return `$${(amountPaid / 100).toFixed(2)}`;\n}";
const NEW_FN = "export function formatAmount(amountPaid) {\n  const cents = amountPaid !== null && typeof amountPaid === 'object' ? amountPaid.amount : amountPaid;\n  if (typeof cents !== 'number') return String(amountPaid);\n  return `$${(cents / 100).toFixed(2)}`;\n}";
const OLD_TEST_BLOCK = "test('firstInvoiceLine renders first invoice', async () => {\n  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: 4200 }] }) });\n  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');\n});";
const NEW_TEST_BLOCK = OLD_TEST_BLOCK + "\n\ntest('formatAmount handles object shape amount_paid', () => {\n  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');\n});\n\ntest('firstInvoiceLine renders object shape amount_paid', async () => {\n  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: { amount: 4200, currency: 'usd' } }] }) });\n  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');\n});";

async function setupScenario() {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-tools-fixrun-'));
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
  writeText(join(tmp, 'serve.mjs'), "import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\nconst server = createServer((_, res) => { res.setHeader('content-type','application/json'); res.end(readFileSync(process.argv[2])); }); server.listen(" + port + ",'127.0.0.1'); process.on('SIGTERM', ()=>server.close(()=>process.exit(0)));\n");
  const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'spec.json')], { stdio: 'ignore' });
  const close = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await new Promise((r) => setTimeout(r, 300));
    const driftlockDir = join(repo, '.driftlock');
    mkdirSync(driftlockDir, { recursive: true });
    const watch = 'http://127.0.0.1:' + port + '/spec.json';
    sh(process.execPath, ['--experimental-strip-types', 'src/cli.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/contract.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=' + watch, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--update'], root);
    writeText(join(tmp, 'spec.json'), newSpec);
    spawnSync(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=' + watch, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir], { cwd: root, encoding: 'utf8' });
    const base = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    return { tmp, repo, driftlockDir, base, server, watch, close };
  } catch (err) {
    close();
    throw err;
  }
}

function scriptedStep(batches: ToolCall[][]) {
  let i = 0;
  return async () => {
    const batch = batches[i];
    i += 1;
    return batch ?? null;
  };
}

test('fixRun via tools: structured executor reaches proven (proof engine decides)', async () => {
  const ctx = await setupScenario();
  try {
    const result = await runFix({
      ...parseObserveArgs([ctx.repo, '--watch=' + ctx.watch, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
      agent: null,
      toolStep: scriptedStep([
        [{ name: 'search_repo', input: { query: 'amountPaid' } }],
        [{ name: 'read_file', input: { path: 'src/invoice.mjs' } }],
        [
          { name: 'apply_patch', input: { path: 'src/invoice.mjs', oldString: OLD_FN, newString: NEW_FN } },
          { name: 'apply_patch', input: { path: 'test/invoice.test.mjs', oldString: OLD_TEST_BLOCK, newString: NEW_TEST_BLOCK } },
        ],
        [{ name: 'git_diff', input: {} }],
      ]),
      base: ctx.base,
      test: 'node --test test/invoice.test.mjs',
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
      trustAgentProof: false,
      proofMode: 'deterministic',
    }, httpFetcher);
    assert.equal(result.code, 0, JSON.stringify(result.report));
    assert.equal(result.report?.proven, true);
    assert.ok(result.runId);
    const events = readFileSync(join(ctx.repo, '.driftlock', 'runs', result.runId as string, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(events.some((e: { type: string }) => e.type === 'tool.completed'));
    assert.ok(events.some((e: { type: string }) => e.type === 'run.completed'));
  } finally {
    ctx.close();
  }
});

test('fixRun via tools: wrong structured patch is blocked by proof, never proven', async () => {
  const ctx = await setupScenario();
  try {
    const result = await runFix({
      ...parseObserveArgs([ctx.repo, '--watch=' + ctx.watch, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
      agent: null,
      toolStep: scriptedStep([
        [{ name: 'apply_patch', input: { path: 'src/invoice.mjs', oldString: 'return `$${(amountPaid / 100).toFixed(2)}`;', newString: 'return `$${(Number(amountPaid) / 100).toFixed(2)}`;' } }],
      ]),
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
    assert.equal(result.report?.stopReason, 'gates_failed');
  } finally {
    ctx.close();
  }
});
