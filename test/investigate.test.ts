import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInvestigationPacket, normalizeDecision, parseDecision, shouldRemediate } from '../src/agent/investigate.ts';
import type { NormalizedChangeEvent, RepoMapping } from '../src/observer/types.ts';

const EVENT: NormalizedChangeEvent = {
  id: 'Stripe:spec:openapi#aaa..bbb',
  provider: 'Stripe',
  sourceId: 'Stripe:spec:openapi',
  sourceKind: 'spec',
  signal: 'spec',
  detectedAt: '2026-01-02T00:00:00.000Z',
  status: 'new',
  summary: 'Stripe:spec:openapi: 1 breaking',
  before: { snapshotId: 'Stripe:spec:openapi#aaa', hash: 'aaa', fetchedAt: '2026-01-01T00:00:00.000Z', url: 'https://example.test/spec.json' },
  after: { snapshotId: 'Stripe:spec:openapi#bbb', hash: 'bbb', fetchedAt: '2026-01-02T00:00:00.000Z', url: 'https://example.test/spec.json' },
  drift: [{ source: 'Stripe:spec:openapi', kind: 'breaking', category: 'schema', path: 'GET /v1/charges 200.id', before: 'string', after: 'number', detail: 'type changed' }],
  citations: ['https://example.test/spec.json'],
};

const REPO: RepoMapping = { name: 'acme', path: '/tmp/acme', providers: ['Stripe'] };

test('investigation packet includes cited evidence and decision path', () => {
  const packet = buildInvestigationPacket(REPO, EVENT, '/tmp/decision.json', '2026-01-02T00:00:00.000Z');
  assert.equal(packet.repo.name, 'acme');
  assert.equal(packet.event.id, EVENT.id);
  assert.equal(packet.decisionPath, '/tmp/decision.json');
  assert.ok(packet.instructions.some((line) => line.includes('Do not invent that an API changed')));
  assert.ok(packet.instructions.some((line) => line.includes('Affected means a code change is warranted now')));
  assert.ok(packet.instructions.some((line) => line.includes('new-feature')));
});

test('parse/normalize decision: only affected remediates', () => {
  const affected = parseDecision(JSON.stringify({
    repo: 'x', eventId: 'x', provider: 'x', classification: 'affected', confidence: 'high',
    summary: 'uses changed field', citations: [], impactedFiles: ['src/pay.ts'], nextAction: 'remediate',
  }));
  assert.ok(affected);
  const normalized = normalizeDecision(affected, REPO, EVENT);
  assert.equal(normalized.classification, 'affected');
  assert.equal(normalized.nextAction, 'remediate');
  assert.equal(shouldRemediate(normalized), true);
  assert.deepEqual(normalized.citations, EVENT.citations); // fills from event evidence

  const maybe = normalizeDecision({
    ...normalized, classification: 'potentially_affected', nextAction: 'remediate', confidence: 'medium',
  }, REPO, EVENT);
  assert.equal(maybe.nextAction, 'monitor');
  assert.equal(shouldRemediate(maybe), false);

  const no = normalizeDecision({
    ...normalized, classification: 'not_affected', nextAction: 'remediate', confidence: 'high',
  }, REPO, EVENT);
  assert.equal(no.nextAction, 'none');
  assert.equal(shouldRemediate(no), false);
});

test('parseDecision rejects invalid shape', () => {
  assert.equal(parseDecision('not json'), null);
  assert.equal(parseDecision(JSON.stringify({ classification: 'affected' })), null);
});
