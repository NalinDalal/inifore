## What changed upstream

- Source: `GET /v1/invoices 200.data[].amount_paid`
- Detection: API drift detected

### Changes (before → after)

- **breaking** [schema] `GET /v1/invoices 200.data[].amount_paid`: integer → object — type changed
- **info** [schema] `GET /v1/invoices 200.data[].amount_paid.amount`: (none) → integer — response property added
- **info** [schema] `GET /v1/invoices 200.data[].amount_paid.currency`: (none) → string — response property added

## How it affects you

- src/invoice.mjs:12 reads .data[0].amount_paid (field)

## What this patch does

- Updates 2 file(s) to match the changed contract.
- Changed: `src/invoice.mjs`
- Changed: `test/invoice.test.mjs`
- Regression tests added: `test/invoice.test.mjs: formatAmount handles object shape amount_paid`, `test/invoice.test.mjs: firstInvoiceLine renders object shape amount_paid`

## Verification (run by DriftLock, not the agent)

- Base: `30b00bcf585bb6a4d6faebf7a8cb3db160af8139`
- Proven: yes
- Rounds: 1
- PASS **red**: base 30b00bcf585bb6a4d6faebf7a8cb3db160af8139: tests failed (exit 1) as required
- PASS **green**: fixed code: tests passed (exit 0)
- PASS **conformance**: every read under an impacted path exists in the new spec

## Test integrity
- Preserved: yes
- Added tests:
  - test/invoice.test.mjs: formatAmount handles object shape amount_paid
  - test/invoice.test.mjs: firstInvoiceLine renders object shape amount_paid

## Unverified / caveats
- No live API integration was executed; verification used the spec diff, captured contracts, and the local test suite only.
- No type checker was configured/run; structural type safety is not independently verified.
- The red gate proves the suite discriminates between base and fix, but does not identify which specific tests failed on the base revision.

## Human review
- Review the diff and the evidence before merge.
- Inifore does not merge or deploy automatically.
