import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fallbackTriage, parseTriagePlan } from '../src/agent/triage.ts';
import type { NormalizedChangeEvent } from '../src/observer/types.ts';

const EVENT: NormalizedChangeEvent = {
  id: 'Stripe:spec:openapi#aaa..bbb', provider: 'Stripe', sourceId: 'Stripe:spec:openapi',
  sourceKind: 'spec', signal: 'spec', detectedAt: '2026-01-02T00:00:00.000Z', status: 'new',
  summary: 'breaking', before: { snapshotId:'a', hash:'a', fetchedAt:'2026-01-01T00:00:00.000Z', url:'u' },
  after: { snapshotId:'b', hash:'b', fetchedAt:'2026-01-02T00:00:00.000Z', url:'u' },
  drift: [{ source:'s', kind:'breaking', category:'schema', path:'p', before:'string', after:'number', detail:'type changed' }],
  citations: ['u'],
};

test('fallbackTriage prioritizes breaking/spec events for investigation', () => {
  const plan = fallbackTriage([EVENT]);
  assert.equal(plan.items[0].priority, 'p0');
  assert.equal(plan.items[0].action, 'investigate');
  assert.equal(plan.items[0].eventId, EVENT.id);
});

test('parseTriagePlan accepts agent JSON', () => {
  const plan = parseTriagePlan(JSON.stringify({ summary:'ok', items:[{ eventId:EVENT.id, provider:'Stripe', signal:'spec', priority:'p1', action:'monitor', reason:'r', citations:['u'] }] }));
  assert.ok(plan);
  assert.equal(plan?.items[0].action, 'monitor');
});
