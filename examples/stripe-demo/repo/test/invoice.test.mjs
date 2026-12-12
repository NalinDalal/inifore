import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, firstInvoiceLine } from '../src/invoice.mjs';

test('formatAmount formats cents number', () => {
  assert.equal(formatAmount(4200), '$42.00');
});

test('firstInvoiceLine renders first invoice', async () => {
  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: 4200 }] }) });
  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');
});
