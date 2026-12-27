import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runFix } from '../src/agent/fixRun.ts';
import { gatherDrift } from '../src/agent/gather.ts';
import { buildBrief } from '../src/agent/brief.ts';
import { parseObserveArgs } from '../src/observer/args.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';
import { createLlmToolStep } from '../src/agent/model/index.ts';
import type { ModelAdapter, ModelRequest, ModelResponse } from '../src/agent/model/types.ts';
import { createToolRuntime } from '../src/agent/tools/index.ts';

const root = resolve(import.meta.dirname, '..');
const fixture = join(root, 'examples/stripe-webhook-demo');

function sh(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stdout}${r.stderr}`);
  return r.stdout;
}
function readJson(p: string) { return JSON.parse(readFileSync(p, 'utf8')); }

class FakeModel implements ModelAdapter {
  readonly id = 'fake-phase5';
  requests: ModelRequest[] = [];
  script: (req: ModelRequest, turn: number) => ModelResponse;
  constructor(script: (req: ModelRequest, turn: number) => ModelResponse) { this.script = script; }
  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(req);
    return this.script(req, this.requests.length);
  }
}
const reply = (id: string, name: string, input: Record<string, unknown>): ModelResponse => ({
  content: null, finishReason: 'tool_calls', toolCalls: [{ id, name, input }],
});
const finish = (text = 'done'): ModelResponse => ({ content: text, finishReason: 'stop', toolCalls: [] });

async function setup(kind: 'spec' | 'changelog') {
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-phase5-'));
  const repo = join(tmp, 'repo');
  cpSync(join(fixture, 'repo'), repo, { recursive: true });
  const beforeName = kind === 'spec' ? 'before.json' : 'changelog-before.md';
  const afterName = kind === 'spec' ? 'after.json' : 'changelog-after.md';
  const before = readFileSync(join(fixture, 'specs', beforeName), 'utf8');
  const after = readFileSync(join(fixture, 'specs', afterName), 'utf8');
  sh('git', ['init'], repo);
  sh('git', ['add', '.'], repo);
  sh('git', ['-c', 'user.email=p5@p5.local', '-c', 'user.name=P5', 'commit', '-m', 'init'], repo);
  writeFileSync(join(tmp, 'source'), before, 'utf8');
  const port = 10000 + Math.floor(Math.random() * 20000);
  writeFileSync(join(tmp, 'serve.mjs'), "import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\nconst s=createServer((_,res)=>{res.setHeader('content-type','application/json');res.end(readFileSync(process.argv[2]));});s.listen(" + port + ",'127.0.0.1');process.on('SIGTERM',()=>s.close(()=>process.exit(0)));\n");
  const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'source')], { stdio: 'ignore' });
  const close = () => { try { server.kill('SIGTERM'); } catch {} };
  try {
    await new Promise((r) => setTimeout(r, 300));
    const driftlockDir = join(repo, '.driftlock');
    mkdirSync(driftlockDir, { recursive: true });
    const watch = `http://127.0.0.1:${port}/${kind === 'spec' ? 'spec.json' : 'changelog.md'}`;
    sh(process.execPath, ['--experimental-strip-types', 'src/cli.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/contract.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watch}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--update'], root);
    writeFileSync(join(tmp, 'source'), after, 'utf8');
    spawnSync(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watch}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir], { cwd: root, encoding: 'utf8' });
    const base = sh('git', ['rev-parse', 'HEAD'], repo).trim();
    return { tmp, repo, driftlockDir, base, watch, close };
  } catch (e) {
    close();
    throw e;
  }
}

test('real Stripe webhook change: detection binds to src/webhook.mjs:15 requirements.errors', async () => {
  const ctx = await setup('spec');
  try {
    const drift = await gatherDrift(parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json')]), httpFetcher);
    assert.equal(drift.ok, true);
    if (!drift.ok) return;
    const breaking = drift.context.result.events.filter((e) => e.kind === 'breaking');
    assert.equal(breaking.length, 1);
    assert.match(breaking[0]?.path ?? '', /requirements\.errors$/);
    assert.match(breaking[0]?.after ?? '', /eventually_due/);
    assert.equal(drift.context.impacts.length, 1);
    assert.equal(drift.context.impacts[0]?.contract.file, 'src/webhook.mjs');
    assert.equal(drift.context.impacts[0]?.field.path, 'requirements.errors');
    const brief = buildBrief(drift.context.impacts, drift.context.bodies);
    assert.equal(brief.tasks.length, 1);
    assert.equal(brief.tasks[0]?.line, 16);
    assert.match(brief.tasks[0]?.changes[0]?.after ?? '', /eventually_due/);
    // CLI drift.json artifact exists
    assert.ok(existsSync(join(ctx.driftlockDir, 'drift.json')));
  } finally { ctx.close(); }
});

test('prose changelog path: breaking events detected but impact remains unresolved (documented gap)', async () => {
  const ctx = await setup('changelog');
  try {
    const drift = await gatherDrift(parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json')]), httpFetcher);
    assert.equal(drift.ok, true);
    if (!drift.ok) return;
    assert.ok(drift.context.result.events.some((e) => e.kind === 'breaking'));
    // Real product gap: prose lines cannot be bound to source fields today.
    assert.equal(drift.context.impacts.length, 0);
  } finally { ctx.close(); }
});

const ORIGINAL = `export function classifyAccount(event) {
  const account = event.data.object;
  return {
    accountId: account.id,
    status: (account.requirements?.errors ?? []).length > 0 ? 'blocked' : 'active',
    errors: account.requirements?.errors ?? [],
    eventuallyDue: account.requirements?.eventually_due ?? [],
  };
}`;
const FIXED = `export function classifyAccount(event) {
  const account = event.data.object;
  const eventuallyDue = account.requirements?.eventually_due ?? [];
  const errors = account.requirements?.errors ?? [];
  const eventuallyDueErrors = errors.filter((e) => eventuallyDue.includes(e.requirement));
  const blockingErrors = errors.filter((e) => !eventuallyDue.includes(e.requirement));
  return {
    accountId: account.id,
    status: blockingErrors.length > 0 ? 'blocked' : 'active',
    errors,
    blockingErrors,
    eventuallyDueErrors,
    eventuallyDue,
  };
}`;
const TEST_ANCHOR = "test('handleAccountUpdated reports account id', () => {";
const NEW_TEST = `test('eventually_due error is surfaced without marking account blocked (2026-07-29)', () => {
  const event = { data: { object: { id: 'acct_4', requirements: { errors: [{ requirement: 'business_profile.url', code: 'invalid' }], currently_due: [], eventually_due: ['business_profile.url'] } } } };
  const result = classifyAccount(event);
  assert.equal(result.status, 'active');
  assert.equal(result.blockingErrors.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.eventuallyDueErrors.length, 1);
  assert.equal(result.eventuallyDueErrors[0].requirement, 'business_profile.url');
});

test('currently due error blocks account after upgrade', () => {
  const event = { data: { object: { id: 'acct_5', requirements: { errors: [{ requirement: 'business_profile.name', code: 'missing' }], currently_due: ['business_profile.name'], eventually_due: [] } } } };
  const result = classifyAccount(event);
  assert.equal(result.status, 'blocked');
  assert.equal(result.blockingErrors.length, 1);
  assert.equal(result.eventuallyDueErrors.length, 0);
});

test('mixed blocking and eventually_due errors: block now and keep both categories', () => {
  const event = { data: { object: { id: 'acct_6', requirements: { errors: [{ requirement: 'business_profile.name', code: 'missing' }, { requirement: 'business_profile.url', code: 'invalid' }], currently_due: ['business_profile.name'], eventually_due: ['business_profile.url'] } } } };
  const result = classifyAccount(event);
  assert.equal(result.status, 'blocked');
  assert.equal(result.errors.length, 2);
  assert.equal(result.blockingErrors.length, 1);
  assert.equal(result.eventuallyDueErrors.length, 1);
});

`;

async function runWorkflow(ctx: Awaited<ReturnType<typeof setup>>, mode: 'correct' | 'incorrect') {
  const model = new FakeModel((_req, turn) => {
    if (turn === 1) return reply('c1', 'read_file', { path: 'src/webhook.mjs' });
    if (turn === 2) return reply('c2', 'read_file', { path: 'test/webhook.test.mjs' });
    if (turn === 3) return reply('c3', 'apply_patch', { path: 'src/webhook.mjs', oldString: ORIGINAL, newString: FIXED });
    if (mode === 'correct' && turn === 4) return reply('c4', 'apply_patch', { path: 'test/webhook.test.mjs', oldString: TEST_ANCHOR, newString: NEW_TEST + TEST_ANCHOR });
    if (turn === (mode === 'correct' ? 5 : 4)) return reply('c5', 'git_diff', {});
    return finish();
  });
  const toolDefs = createToolRuntime({ repo: ctx.repo, testCommand: '' }).registry.list();
  return runFix({
    ...parseObserveArgs([ctx.repo, `--watch=${ctx.watch}`, '--watch-only', '--baseline', join(ctx.driftlockDir, 'baseline.json'), '--out', ctx.driftlockDir]),
    agent: null,
    base: ctx.base,
    test: 'node --test test/webhook.test.mjs',
    maxRounds: 2,
    allowDirty: true,
    prepareOnly: false,
    quiet: true,
    model: {
      adapter: model,
      model: 'fake-phase5',
      limits: { maxTurns: 8, maxCallsPerTurn: 4, maxTotalCalls: 20 },
    },
    onEvent: () => {},
  }, httpFetcher);
}

test('Scenario A: model-driven correct remediation modifies source, adds regression test, reaches proven', async () => {
  const ctx = await setup('spec');
  try {
    const res = await runWorkflow(ctx, 'correct');
    assert.equal(res.code, 0, JSON.stringify({ report: res.report, reason: res.reason }));
    assert.equal(res.report?.proven, true);
    assert.equal(res.report?.stopReason, 'proven');
    assert.ok(res.report?.changedFiles.includes('src/webhook.mjs'), 'must modify application source, not only snapshot');
    assert.ok(res.report?.changedFiles.includes('test/webhook.test.mjs'));
    assert.ok(res.report?.integrity.addedTitles.some((t) => /eventually_due/.test(t)));
    const gates = res.report?.proof?.gates ?? [];
    assert.equal(gates.find((g) => g.name === 'red')?.passed, true);
    assert.equal(gates.find((g) => g.name === 'green')?.passed, true);
    assert.equal(gates.find((g) => g.name === 'conformance')?.passed, true);
    // Verify app behavior under new payload directly
    const app = await import(join(ctx.repo, 'src/webhook.mjs') + `?v=${Date.now()}`);
    const newPayload = { data: { object: { id: 'a', requirements: { errors: [{ requirement: 'business_profile.url' }], eventually_due: ['business_profile.url'] } } } };
    const result = app.classifyAccount(newPayload);
    assert.equal(result.status, 'active');
    assert.equal(result.errors.length, 1, 'provider error must not be discarded');
    assert.equal(result.eventuallyDueErrors.length, 1);
    const oldBlocking = { data: { object: { id: 'b', requirements: { errors: [{ requirement: 'business_profile.name' }], currently_due: ['business_profile.name'], eventually_due: [] } } } };
    assert.equal(app.classifyAccount(oldBlocking).status, 'blocked');
    // PR delivery preview (no external writes)
    const pr = sh(process.execPath, ['--experimental-strip-types', 'src/pr.ts', ctx.repo, '--base', ctx.base, '--out', join(ctx.driftlockDir, 'pr')], root);
    assert.match(pr, /PR not created/);
    const prBody = readFileSync(join(ctx.driftlockDir, 'pr', 'pr.md'), 'utf8');
    assert.match(prBody, /Stripe changelog 2026-07-29/);
    assert.match(prBody, /src\/webhook\.mjs:\d+ reads \.requirements\.errors/);
    assert.match(prBody, /Redact|review the diff|Human review/i);
  } finally { ctx.close(); }
});

test('Scenario B: incomplete model patch is blocked by proof with actionable reason', async () => {
  const ctx = await setup('spec');
  try {
    const res = await runWorkflow(ctx, 'incorrect');
    assert.equal(res.code, 1);
    assert.equal(res.report?.proven, false);
    assert.equal(res.report?.stopReason, 'gates_failed');
    const gates = res.report?.proof?.gates ?? [];
    assert.equal(gates.find((g) => g.name === 'red')?.passed, false);
    assert.equal(gates.find((g) => g.name === 'green')?.passed, true);
    const feedback = readFileSync(join(ctx.driftlockDir, 'feedback.txt'), 'utf8');
    assert.match(feedback, /add a focused regression test/);
    const denied = spawnSync(process.execPath, ['--experimental-strip-types', 'src/pr.ts', ctx.repo, '--base', ctx.base], { cwd: root, encoding: 'utf8' });
    assert.notEqual(denied.status, 0);
    assert.match(denied.stderr, /refusing to create PR: remediation is not proven/);
  } finally { ctx.close(); }
});
