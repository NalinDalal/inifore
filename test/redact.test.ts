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
  const fakeGh = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz123456';
  const fakeBearer = 'Bearer ' + 'abcdefghijklmnopqrstuvwxyz';
  const out = redactSecrets(fakeGh + ' ' + fakeBearer);
  assert.equal(out.includes(fakeGh), false);
  assert.equal(out.includes('Bearer abcdefghijklmnopqrstuvwxyz'), false);
  assert.match(out, /\[REDACTED\]/);
});
