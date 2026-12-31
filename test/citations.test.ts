import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unsupportedCitations } from '../be/src/backend/pipeline/shared.ts';
import type { VerifiedLocation } from '../be/src/backend/pipeline/shared.ts';

const EVIDENCE = ['https://api.example.test/spec.json'];

function location(claim: string, verified: boolean): VerifiedLocation {
  return {
    claim,
    path: claim.split(':')[0] ?? null,
    line: null,
    snippet: null,
    exists: verified,
    verified,
    reason: verified ? 'field reference found' : 'file not found in repository',
  };
}

test('a citation that resolves to the changed field is supported evidence', () => {
  const citations = [...EVIDENCE, 'src/github.ts:31', 'src/github.ts:32'];
  const verified = [location('src/github.ts:31', true), location('src/github.ts:32', true)];
  assert.deepEqual(unsupportedCitations(citations, EVIDENCE, verified), []);
});

test('evidence URLs are never reported as invented sources', () => {
  assert.deepEqual(unsupportedCitations(EVIDENCE, EVIDENCE, []), []);
  assert.deepEqual(unsupportedCitations(['https://elsewhere.test/x'], EVIDENCE, []), []);
});

test('a citation the repository cannot back is reported once', () => {
  const citations = ['src/ghost.ts:9', 'src/ghost.ts:9', 'src/github.ts:31'];
  const verified = [location('src/github.ts:31', true), location('src/ghost.ts:9', false)];
  assert.deepEqual(unsupportedCitations(citations, EVIDENCE, verified), ['src/ghost.ts:9']);
});

test('blank citations are ignored, and the list is bounded', () => {
  const many = Array.from({ length: 60 }, (_, index) => `src/file${index}.ts:1`);
  assert.equal(unsupportedCitations(['', '   ', ...many], EVIDENCE, []).length, 40);
});

test('a cited line verifies against any changed field, not only the first', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { verifyLocations } = await import('../be/src/backend/pipeline/shared.ts');
  const dir = await mkdtemp(join(tmpdir(), 'inifore-verify-'));
  try {
    await writeFile(join(dir, 'client.ts'), [
      'const body = await response.json();',
      'return {',
      '  limit: body.rate.limit,',
      '  remaining: body.rate.remaining,',
      '};',
    ].join('\n'), 'utf8');
    const verified = await verifyLocations(dir, ['client.ts:3', 'client.ts:4', 'client.ts:1'], ['limit', 'remaining']);
    assert.deepEqual(verified.map((entry) => entry.verified), [true, true, false]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
