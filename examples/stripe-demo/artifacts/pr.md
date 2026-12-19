## Summary

Automated remediation prepared by Inifore. This PR is proposed only after independent verification gates passed.

- Base: `dc873aed74abb4bd65abe3bd80aaedade4f6268c`
- Proven: yes
- Rounds: 1

## Changed files
- `src/invoice.mjs`
- `test/invoice.test.mjs`

## Verification
- PASS **red**: base dc873aed74abb4bd65abe3bd80aaedade4f6268c: tests failed (exit 1) as required
- PASS **green**: fixed code: tests passed (exit 0)
- PASS **conformance**: every read under an impacted path exists in the new spec

## Test integrity
- Preserved: yes
- Added tests:
  - test/invoice.test.mjs: firstInvoiceLine reads amount from money object

## Unverified / caveats
- No live API integration was executed; verification used the spec diff, captured contracts, and the local test suite only.
- No type checker was configured/run; structural type safety is not independently verified.
- The red gate proves the suite discriminates between base and fix, but does not identify which specific tests failed on the base revision.

## Human review
- Review the diff and the evidence before merge.
- Inifore does not merge or deploy automatically.
