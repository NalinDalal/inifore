# Stripe webhook proof — PROVEN

Generated: 2026-12-28T17:27:03.854Z

Scenario: Stripe account.updated webhook: requirements.errors now includes eventually_due requirements (2026-07-29.preview)

## Hypotheses

| # | Hypothesis | Result | Evidence |
|---|---|---|---|
| 1 | Detection works | PASS | POST /webhooks/account.updated (severity: breaking); sync result: 1 breaking / 1 impact |
| 2 | Impact analysis works | PASS | src/webhook.mjs:16 field requirements.errors (field) |
| 3 | Understanding works | PASS | Investigation: affected / high; summary in investigation.json |
| 4 | Remediation works | PASS | Changed: src/webhook.mjs, test/webhook.test.mjs, .driftlock/packet.json, .driftlock/packet.md, .driftlock/self-proof.json; see remediation.patch |
| 5 | Validation works | PASS | Gates: red=PASS, green=PASS, conformance=PASS; tests exit 0 |

## What was verified

- Backend API + durable worker executed the whole flow; static frontend was served separately and stayed healthy.
- Baseline sync stored the pre-change spec; swapping the served spec to the after-change contract produced one breaking change.
- Deterministic impact matched `src/webhook.mjs` field `requirements.errors`.
- Investigation ran with the configured agent and classified the change `affected` with an evidence-backed explanation.
- Remediation modified `src/webhook.mjs` and added a regression test to `test/webhook.test.mjs`; red, green, conformance, and test-integrity checks passed.
- `create-pr` returned 409 because the proof ran on a local checkout; the reviewable patch is `remediation.patch` and the remediation detail in `change-detail.json`.

## Not claimed by this run

- Live GitHub App install/OAuth/clone/draft PR: this run uses a local checkout of the fixture repository. Live GitHub delivery requires an owner-approved GitHub repo and installation.
- Real production Stripe traffic or a real customer repository.
- External developer validation.

## Reproduce

```bash
node scripts/verify-stripe-webhook.mjs --out artifacts/validation/stripe-webhook-proof
```

The configured agent defaults to `INIFORE_AGENT_CMD` or `opencode run`. Secrets are never written to the proof files; temporary workspace paths are replaced with `<workdir>`.
