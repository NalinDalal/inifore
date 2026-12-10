import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffText } from '../src/observer/textDiff.ts';

test('textDiff: identical content produces no events', () => {
  assert.deepEqual(diffText('demo', 'same', 'same'), []);
});

test('textDiff: deprecation wording classifies as breaking', () => {
  const events = diffText(
    'Stripe:changelog',
    '# Changelog\n\n## 2026-01-01\nAdded things\n',
    '# Changelog\n\n## 2026-01-01\nAdded things\n\nThe email field is deprecated and will be removed\n',
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'breaking');
  assert.equal(events[0].category, 'changelog');
  assert.match(events[0].after ?? '', /deprecated/);
});

test('textDiff: scheduled change is a warning, plain entry is info', () => {
  const events = diffText(
    'demo:changelog',
    'v1',
    ['v1', 'Effective March 1 the limit changes', 'New endpoint /v2/things'].join('\n'),
  );

  const scheduled = events.find((event) => /Effective/.test(event.after ?? ''));
  assert.equal(scheduled?.kind, 'warning');
  const plain = events.find((event) => /New endpoint/.test(event.after ?? ''));
  assert.equal(plain?.kind, 'info');
});

test('textDiff: unchanged lines are not re-reported', () => {
  const before = ['a', 'b', 'c'].join('\n');
  const after = ['a', 'b', 'c', 'd'].join('\n');
  const events = diffText('demo', before, after);
  assert.equal(events.length, 1);
  assert.equal(events[0].after, 'd');
});
