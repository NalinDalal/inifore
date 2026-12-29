import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

const html = await readFile(join(import.meta.dirname, '..', 'frontend', 'index.html'), 'utf8');

test('frontend experience: working session auth, local connect and plain-language onboarding', () => {
  // Session cookie is HttpOnly; the client must not gate SSE on document.cookie.
  assert.equal(html.includes('document.cookie'), false);
  assert.match(html, /credentials: 'include'/);
  assert.match(html, /\/api\/v1\/events/);

  // A local folder path is a first-class connect option for non-GitHub users.
  assert.match(html, /id="local-connect-form"/);
  assert.match(html, /\/api\/v1\/repos\/local/);
  assert.match(html, /Continue on this computer/);
  assert.match(html, /id="local-login-btn"/);

  // The client is branded Inifore and keeps the human-review promise visible.
  assert.doesNotMatch(html, /DriftLock/);
  assert.match(html, /Sign in with GitHub/);
  assert.match(html, /Merging stays a human action/);
  assert.match(html, /Fix it automatically/);
});

test('frontend experience: CSRF applies to every write method, including DELETE', () => {
  assert.match(html, /!\[\s*'GET',\s*'HEAD'\s*\]\.includes\(method\)/);
  assert.match(html, /X-CSRF-Token/);
});
