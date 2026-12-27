import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canTransition, assertTransition, isTerminal } from '../src/agent/runTypes.ts';
import { appendEvent, createRunRecord, loadRun, makeEvent, newRunId, saveRun, transitionRun, eventsJsonlPath } from '../src/agent/runState.ts';

test('run transitions: valid lifecycle paths', () => {
  assert.equal(canTransition('created', 'running'), true);
  assert.equal(canTransition('running', 'waiting_tool'), true);
  assert.equal(canTransition('waiting_tool', 'verifying'), true);
  assert.equal(canTransition('verifying', 'proven'), true);
  assert.equal(canTransition('verifying', 'blocked'), true);
  assert.equal(canTransition('running', 'no_impact'), true);
  assert.equal(canTransition('running', 'cancelled'), true);
  assert.equal(canTransition('waiting_tool', 'cancelled'), true);
  assert.equal(canTransition('verifying', 'cancelled'), true);
});

test('run transitions: invalid transitions throw', () => {
  assert.equal(canTransition('created', 'proven'), false);
  assert.equal(canTransition('proven', 'running'), false);
  assert.equal(canTransition('blocked', 'proven'), false);
  assert.throws(() => assertTransition('created', 'proven'), /invalid run transition/);
  assert.throws(() => assertTransition('proven', 'running'), /invalid run transition/);
});

test('terminal states', () => {
  for (const s of ['proven', 'blocked', 'failed', 'no_impact', 'cancelled'] as const) assert.equal(isTerminal(s), true);
  for (const s of ['created', 'running', 'waiting_tool', 'verifying'] as const) assert.equal(isTerminal(s), false);
});

test('run state persists and reloads', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'inifore-run-'));
  const runId = newRunId();
  const rec = createRunRecord({ runId, repo, base: 'abc', agent: 'echo hi', test: 'npm test', maxRounds: 2 });
  await saveRun(repo, rec);
  const loaded = await loadRun(repo, runId);
  assert.ok(loaded);
  assert.equal(loaded!.runId, runId);
  assert.equal(loaded!.status, 'created');
  assert.equal(loaded!.base, 'abc');
  assert.equal(loaded!.maxRounds, 2);
});

test('events append as valid JSONL and transitions are recorded', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'inifore-run-'));
  const runId = newRunId();
  const rec = createRunRecord({ runId, repo, base: null, agent: null, test: 'npm test', maxRounds: 1 });
  await saveRun(repo, rec);
  await appendEvent(repo, makeEvent(runId, 'run.started', 'prepare', { detail: { x: 1 } }));
  await transitionRun(repo, rec, 'running', 'prepare', { detail: { step: 'gather' } });
  await transitionRun(repo, rec, 'no_impact', 'prepare', { reason: 'none', eventType: 'run.blocked' });
  const lines = readFileSync(eventsJsonlPath(repo, runId), 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  const events = lines.map(l => JSON.parse(l));
  assert.equal(events[0].type, 'run.started');
  assert.equal(events[0].runId, runId);
  assert.equal(events[1].type, 'run.stage_changed');
  assert.equal(events[1].status, 'running');
  assert.equal(events[2].status, 'no_impact');
  for (const e of events) {
    assert.equal(typeof e.ts, 'string');
    assert.equal(typeof e.runId, 'string');
    assert.equal(typeof e.type, 'string');
  }
  const loaded = await loadRun(repo, runId);
  assert.equal(loaded!.status, 'no_impact');
  assert.equal(loaded!.reason, 'none');
  assert.ok(loaded!.endedAt);
});
