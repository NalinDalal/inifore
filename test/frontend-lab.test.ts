import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const lab = await readFile(join(ROOT, 'frontend/src/LabApp.tsx'), 'utf8');
const styles = await readFile(join(ROOT, 'frontend/src/styles.css'), 'utf8');
const vite = await readFile(join(ROOT, 'frontend/vite.config.ts'), 'utf8');

test('design lab: three distinct coded directions use the same real product evidence', () => {
  for (const component of ['SignalBlast', 'NightShift', 'ColorField']) {
    assert.match(lab, new RegExp(`function ${component}\\(`));
  }
  assert.match(lab, /src\/webhook\.mjs:16/);
  assert.match(lab, /RED PASS/);
  assert.match(lab, /GREEN PASS/);
  assert.match(lab, /CONFORMANCE PASS/);
  assert.match(lab, /DRAFT PR #5/);
  assert.match(lab, /No production changes/);
  assert.doesNotMatch(lab, /—/);
});

test('design lab: motion is one-shot, replayable, and disabled by the existing reduced-motion rule', () => {
  assert.match(lab, /Replay motion/);
  assert.match(styles, /--animate-beam-one: beam-one 1050ms/);
  assert.match(styles, /--animate-title-in: title-in 650ms/);
  assert.doesNotMatch(styles, /infinite/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
});

test('design lab: built as a separate client entry without touching the production landing route', () => {
  assert.match(vite, /lab: resolve\(import\.meta\.dirname, 'lab\.html'\)/);
  assert.match(vite, /app: resolve\(import\.meta\.dirname, ENTRY\)/);
  assert.doesNotMatch(lab, /src\/backend|node:sqlite|INIFORE_SECRET|DRIFTLOCK_SECRET/);
});
