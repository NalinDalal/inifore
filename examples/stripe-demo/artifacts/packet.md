# Inifore Fix Packet

This packet is the deterministic evidence for one verified API drift. Your job is to fix the affected code so every required acceptance criterion passes.

## Context
- Repo: /tmp/driftlock-stripe-demo/repo
- Generated: 2026-12-12T11:44:54.006Z
- Test command: `node --test test/invoice.test.mjs`

## Mission
1. Investigate the affected code and tests.
2. Determine the minimal correct fix for the API shape change.
3. Edit the source code. Add/update tests if needed so the new shape is covered (do not delete or weaken existing tests).
4. Run `node --test test/invoice.test.mjs` until it passes.
5. Do not invent fields that are not present in the new spec/shape.

## Acceptance criteria (verification before implementation)
- [A1] (REQUIRED) The test suite passes: `node --test test/invoice.test.mjs` exits 0.
  - check: run tests (green gate)
- [A2] (REQUIRED) Every pre-existing test title is still present (do not delete or weaken existing tests).
  - check: test-title integrity against baseline
- [A3] (REQUIRED) At least one test exercises the new API shape described in this packet (a discriminating test that would fail on the old code).
  - check: red gate fails on base + green gate passes on fix
- [A4] (REQUIRED) The proof gates pass: red (base fails), green (fix passes), conformance (no invented fields).
  - check: node src/prove.ts --base <rev>
- [A5] (REQUIRED) The patch reads only fields that exist in the new spec/shape; no invented properties.
  - check: conformance gate
- [A6] (REVIEW) Changes are limited to impacted source files and tests; any other change is listed for human review.
  - check: changed-files report (review only)
- [A7] (REQUIRED) Pre-existing tests (must remain):
- test/invoice.test.mjs: formatAmount formats cents number
- test/invoice.test.mjs: firstInvoiceLine renders first invoice
  - check: integrity checklist

## Drift / impacts
### src/invoice.mjs:12 reads .data[0].amount_paid [field] (Stripe)
- new type: object
- new property: .amount: integer
- new property: .currency: string
- BREAKING GET /v1/invoices 200.data[].amount_paid [integer -> object] — type changed

## Representative new-shape fixture (from spec)
```json
{
  "amount": 0,
  "currency": "value"
}
```

## Affected source files
### src/invoice.mjs
```
const STRIPE_URL = 'https://api.stripe.com/v1/invoices';

/** Formats an invoice amount for the billing report. */
export function formatAmount(amountPaid) {
  if (typeof amountPaid !== 'number') return String(amountPaid);
  return `$${(amountPaid / 100).toFixed(2)}`;
}

export async function firstInvoiceLine(fetchImpl = fetch) {
  const res = await fetchImpl(STRIPE_URL);
  const data = await res.json();
  return `${data.data[0].id}: ${formatAmount(data.data[0].amount_paid)}`;
}

```

## Existing tests
### test/invoice.test.mjs
Test titles:
- formatAmount formats cents number
- firstInvoiceLine renders first invoice
```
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

```

## Contracts (what the code reads)
- src/invoice.mjs:11 provider=Stripe fields=[data[0].id:12, data[0].amount_paid:12]

## Report back
When done, leave the fixed code and tests in the working tree. Inifore will run the independent verification gates.
