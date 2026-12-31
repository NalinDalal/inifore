import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanChangeText, driftChangeLine, driftHeadline, isTextChange } from '../src/shared/changeText.ts';
import type { DriftView } from '../be/src/backend/models.ts';

function changelogDrift(): DriftView {
  return {
    id: 'd2', repo_id: 'r1', provider: 'Stripe', severity: 'breaking',
    detected_at: '2026-12-28T01:00:00.000Z', source_kind: 'changelog', source_id: 'Stripe:changelog:x',
    summary: 'Stripe:changelog:x: 1 breaking, 1 info',
    payload: JSON.stringify({
      id: 'e2', provider: 'Stripe', sourceId: 'Stripe:changelog:x', sourceKind: 'changelog', signal: 'announcement',
      detectedAt: '2026-12-28T01:00:00.000Z', status: 'new', summary: 's',
      before: { snapshotId: 's1', hash: 'h1', fetchedAt: '2026-12-28T00:00:00.000Z', url: 'https://stripe.com/changelog' },
      after: { snapshotId: 's2', hash: 'h2', fetchedAt: '2026-12-28T01:00:00.000Z', url: 'https://stripe.com/changelog' },
      drift: [{
        source: 'Stripe:changelog:x', kind: 'breaking', category: 'changelog', path: 'Stripe:changelog:x',
        before: '<html><body>Old text</body></html>', after: '<html id="y"><body><p>Charges now return a <b>billing_mode</b> object.</p></body></html>',
        detail: 'changelog updated',
      }],
      citations: [],
    }),
    impacts: '[]',
  } as DriftView;
}

test('cleanChangeText strips tags, decodes entities, collapses and truncates', () => {
  assert.equal(cleanChangeText('<p>Hello&nbsp;<b>world</b></p>'), 'Hello world');
  assert.equal(cleanChangeText('<html id="x"><body>Big &amp; bold</body></html>').includes('<'), false);
  assert.equal(cleanChangeText('<script>alert(1)</script>Safe'), 'Safe');
  assert.ok(cleanChangeText('x'.repeat(300), 50).length <= 50);
  assert.equal(cleanChangeText(null), '');
  assert.equal(cleanChangeText(''), '');
});

test('changelog payloads render as prose, never raw markup, in list lines', () => {
  const drift = changelogDrift();
  assert.equal(driftHeadline(drift), 'Stripe changelog updated');
  const line = driftChangeLine(drift);
  assert.doesNotMatch(line, /<html|<body|<b>/);
  assert.match(line, /billing_mode/);
  assert.ok(line.length < 160, `line stays table-sized: ${line.length}`);
});

test('structured field changes keep before/after shape and detection', () => {
  const drift = {
    ...changelogDrift(),
    source_kind: 'spec',
    payload: JSON.stringify({
      id: 'e3', provider: 'Stripe', sourceId: 'Stripe:spec', sourceKind: 'spec', signal: 'spec',
      detectedAt: '2026-12-28T01:00:00.000Z', status: 'new', summary: 's',
      before: { snapshotId: 's1', hash: 'h1', fetchedAt: '2026-12-28T00:00:00.000Z', url: 'http://127.0.0.1:9/spec.json' },
      after: { snapshotId: 's2', hash: 'h2', fetchedAt: '2026-12-28T01:00:00.000Z', url: 'http://127.0.0.1:9/spec.json' },
      drift: [{ source: 'Stripe:spec', kind: 'breaking', category: 'schema', path: 'GET /v1/customers/{id} 200.username', before: 'string', after: null, detail: 'response property removed' }],
      citations: [],
    }),
  } as DriftView;
  assert.equal(driftHeadline(drift), 'GET /v1/customers/{id}');
  const line = driftChangeLine(drift);
  assert.match(line, /username: string → removed/);
});

test('isTextChange distinguishes prose and markup-bearing entries from structured ones', () => {
  assert.equal(isTextChange({ category: 'changelog', before: null, after: '<p>x</p>' }), true);
  assert.equal(isTextChange({ category: 'schema', before: '<b>x</b>', after: null }), true);
  assert.equal(isTextChange({ category: 'schema', before: 'string', after: null }), false);
  assert.equal(isTextChange({ category: 'docs', before: 'a', after: 'b' }), true);
});
