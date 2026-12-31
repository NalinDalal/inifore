import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const landing = await readFile(join(ROOT, 'frontend/src/pages/LandingPage.tsx'), 'utf8');
const app = await readFile(join(ROOT, 'frontend/src/App.tsx'), 'utf8');

test('landing page: signed-out root is public while protected routes still require sign-in', () => {
  assert.ok(app.includes("health && authReady && !authenticated && navPath === '/'"));
  assert.match(app, /return <LandingPage \/>/);
  assert.ok(app.includes("!authenticated && path !== '/login' && path !== '/'"));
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
  assert.match(landing, /Static discovery can miss dynamic or indirect data flow/);
});

test('landing page: proof tabs implement keyboard navigation and persistent panel relationships', () => {
  assert.match(landing, /role="tablist"/);
  assert.match(landing, /role="tab"/);
  assert.match(landing, /role="tabpanel"/);
  assert.match(landing, /aria-controls=\{`proof-panel-\$\{tab\.id\}`\}/);
  assert.match(landing, /aria-labelledby=\{`proof-tab-\$\{tab\.id\}`\}/);
  assert.match(landing, /hidden=\{active !== tab\.id\}/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
    assert.match(landing, new RegExp(`event\\.key === '${key}'`));
  }
});

test('landing page: system theme, saved preference, reduced motion and plain copy', () => {
  assert.match(landing, /prefers-color-scheme: dark/);
  assert.match(landing, /inifore-public-theme/);
  assert.match(landing, /localStorage\.setItem/);
  assert.match(landing, /aria-pressed=\{theme === 'dark'\}/);
  assert.doesNotMatch(landing, /—/);
  assert.doesNotMatch(landing, /lorem ipsum/i);
});
