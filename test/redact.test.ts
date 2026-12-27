import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '../src/security/redact.ts';

test('redactSecrets masks common tokens', () => {
  const fakeStripeKey = 'sk_' + 'live_' + 'FAKEKEYFORTEST0000000000';
  const out = redactSecrets('token=' + fakeStripeKey);
  assert.equal(out.includes(fakeStripeKey), false);
  assert.match(out, /\[REDACTED\]/);
});

test('redactSecrets masks github and bearer tokens', () => {
  const out = redactSecrets('ghp_abcdefghijklmnopqrstuvwxyz123456 Bearer abcdefghijklmnopqrstuvwxyz');
  assert.equal(out.includes('ghp_abcdefghijklmnopqrstuvwxyz123456'), false);
  assert.equal(out.includes('abcdefghijklmnopqrstuvwxyz'), false);
  assert.match(out, /\[REDACTED\]/);
});
