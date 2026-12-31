import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
/**
 * The old `frontend/` client was removed; `fe/` is the current web client and
 * its root component owns both the landing page and the recorded proof
 * walkthrough, so both roles resolve to the same file here.
 *
 * These assertions are the quality gates the vitest suite in `fe/` does not
 * cover: ARIA panel relationships, the system theme probe, the no-em-dash and
 * no-placeholder-copy rules, and the honest-limits wording.
 */
const landing = await readFile(join(ROOT, 'fe/src/App.tsx'), 'utf8');

test('landing page: the public root offers the real entry points', () => {
  assert.match(landing, /API drift control plane/);
  assert.match(landing, /Start with a repo/);
  assert.match(landing, /Sign in with GitHub/);
});

test('landing page: interactive proof uses the recorded fixture and states its limits', () => {
  assert.match(landing, /src\/webhook\.mjs:16/);
  assert.match(landing, /Draft PR #5 opened for human review/);
  assert.match(landing, /3 OF 3 GATES PASSED/);
  assert.match(landing, /not live production traffic/);
  assert.match(landing, /The agent does not grade its own work/);
  assert.match(landing, /Any failed gate means unproven/);
  // JSX wraps this sentence across lines, so allow the break.
  assert.match(landing, /Static discovery can miss dynamic or indirect data\s+flow/);
});

test('landing page: proof tabs implement keyboard navigation and persistent panel relationships', () => {
  assert.match(landing, /role="tablist"/);
  assert.match(landing, /role="tab"/);
  assert.match(landing, /role="tabpanel"/);
  assert.match(landing, /aria-controls=\{`proof-panel-\$\{tab\.id\}`\}/);
  assert.match(landing, /aria-labelledby=\{`proof-tab-\$\{tab\.id\}`\}/);
  assert.match(landing, /hidden=\{active !== tab\.id\}/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
    assert.match(landing, new RegExp(`event\\.key === ["']${key}["']`));
  }
});

test('landing page: system theme, saved preference, reduced motion and plain copy', () => {
  assert.match(landing, /prefers-color-scheme: dark/);
  assert.match(landing, /inifore-public-theme/);
  assert.match(landing, /localStorage\.setItem/);
  assert.match(landing, /aria-pressed=\{theme === ["']dark["']\}/);
  assert.doesNotMatch(landing, /—/);
  assert.doesNotMatch(landing, /lorem ipsum/i);
});
