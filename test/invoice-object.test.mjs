import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount } from '../src/invoice.mjs';

test('formatAmount handles an object amount_paid', () => {
  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');
});
