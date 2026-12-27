## What changed upstream

- Source: `unknown`
- Detection: API drift detected

## How it affects you

- Affected/changed file: `src/invoice.mjs`
- Affected/changed file: `test/invoice.test.mjs`

## What this patch does

- Updates 2 file(s) to match the changed contract.
- Changed: `src/invoice.mjs`
- Changed: `test/invoice.test.mjs`
- Regression tests added: `test/invoice.test.mjs: formatAmount handles object shape amount_paid`, `test/invoice.test.mjs: firstInvoiceLine renders object shape amount_paid`

## Verification (run by DriftLock, not the agent)

- Base: `0aa5428b659eeda742b73b80c9a93c7d72d42134`
- Proven: yes
- Rounds: 1
- PASS **red**: base 0aa5428b659eeda742b73b80c9a93c7d72d42134: tests failed (exit 1) as required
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
