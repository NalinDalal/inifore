import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frontendSource } from './helpers/frontend-source.ts';

// The client is a React + TypeScript app; every assertion below runs against
// all of its sources concatenated, so the checks are unchanged from the
// single-file client they replaced.
const source = await frontendSource();

test('frontend experience: working session auth, local connect and plain-language onboarding', () => {
  // Session cookie is HttpOnly; the client must not gate SSE on document.cookie.
  assert.equal(source.includes('document.cookie'), false);
  assert.match(source, /credentials: 'include'/);
  assert.match(source, /\/api\/v1\/events/);

  // A local folder path is a first-class connect option for non-GitHub users.
  assert.match(source, /id="local-connect-form"/);
  assert.match(source, /\/api\/v1\/repos\/local/);
  assert.match(source, /Continue on this computer/);
  assert.match(source, /id="local-login-btn"/);

  // The client is branded Inifore and keeps the human-review promise visible.
  assert.doesNotMatch(source, /DriftLock/);
  assert.match(source, /Sign in with GitHub/);
  assert.match(source, /Merging stays a human action/);
  assert.match(source, /Fix it automatically/);
});

test('frontend experience: CSRF applies to every write method, including DELETE', () => {
  assert.match(source, /!\[\s*'GET',\s*'HEAD'\s*\]\.includes\(method\)/);
  assert.match(source, /X-CSRF-Token/);
});
