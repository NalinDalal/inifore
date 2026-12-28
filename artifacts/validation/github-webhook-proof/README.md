# GitHub-connected webhook proof — PROVEN

Generated: 2026-12-28T17:34:31.187Z

Repository: [NalinDalal/driftlock-acceptance-fixture](https://github.com/NalinDalal/driftlock-acceptance-fixture) (branch `stripe-webhook-proof`)
Draft PR: https://github.com/NalinDalal/driftlock-acceptance-fixture/pull/5 (#5, draft=true, state=open, base=`stripe-webhook-proof`, head=`inifore/stripe-s6lusvxksrdj-3nt6`)

Scenario: Stripe account.updated webhook: requirements.errors now includes eventually_due requirements (2026-07-29.preview)

## Hypotheses

| # | Hypothesis | Result | Evidence |
|---|---|---|---|
| 1 | Detection works | PASS | `POST /webhooks/account.updated` breaking change detected on the live GitHub repo clone after swapping the served Stripe spec |
| 2 | Impact analysis works | PASS | `src/webhook.mjs:16` field `requirements.errors` (confidence: field); snippet: `status: (account.requirements?.errors ?? []).length > 0 ? 'blocked' : 'active',` |
| 3 | Understanding works | PASS | Investigation: affected / high; evidence-backed summary in `investigation.json` |
| 4 | Remediation works | PASS | Changed files on draft PR: `src/webhook.mjs` (+12/-5), `test/webhook.test.mjs` (+13/-0); patch in `remediation.patch` |
| 5 | Validation works | PASS | Gates: red=PASS: base abcb442e6e757f1d6cd32f908b73fe90f74a0dfd: tests failed (exit 1) as required<br>green=PASS: fixed code: tests passed (exit 0)<br>conformance=PASS: every read under an impacted path exists in the new spec; test integrity preserved: true; draft PR opened for review |

## What was executed live

1. **GitHub repository connect** — backend called GitHub with the authorized user token, matched the installation (`198525639` / NalinDalal) and connected `NalinDalal/driftlock-acceptance-fixture` at branch `stripe-webhook-proof`.
2. **Sync/clone** — DriftLock cloned the branch using a live GitHub App installation token, captured contracts and stored the baseline from `before.json`.
3. **Trigger** — served `after.json` and synced again → 1 breaking change.
4. **Investigate** — real `opencode run` agent classified `affected` / `high` and explained the `eventually_due` misclassification.
5. **Remediate** — real agent patched `src/webhook.mjs` and added a regression test to `test/webhook.test.mjs`; red/green/conformance gates passed (`proven=true`).
6. **Draft PR** — DriftLock created commit `6ca2c7cdf151c4f5dd96bf381c4b3a0d6960b0a7` on branch `inifore/stripe-s6lusvxksrdj-3nt6` through the GitHub API and opened draft PR https://github.com/NalinDalal/driftlock-acceptance-fixture/pull/5 with base `stripe-webhook-proof`. `main` stayed at `640bce15ff238a2067fd9aab07d6f9102c9de9e1` (untouched).

## Checks

- PASS `githubRepoAvailable`
- PASS `githubRepoConnected`
- PASS `detectedBreakingChange`
- PASS `impactExact`
- PASS `investigationAffected`
- PASS `remediationProven`
- PASS `sourceChanged`
- PASS `testAdded`
- PASS `draftPrCreated`
- PASS `prContainsSourceAndTest`
- PASS `mainUntouched`

## Files

- `proof.json` — complete structured run record.
- `change-detail.json` — detected change, deterministic impacts, remediation, PR summary.
- `investigation.json` — investigation result and decision artifact.
- `remediation.patch` — exact verified source + test diff uploaded to the draft PR.
- `pull-request.json` — PR metadata and changed files read back from GitHub.
- `reproduce.md` — how the run was performed.

## Not claimed

- The Stripe spec used is a local machine-readable encoding of the documented Stripe change (`examples/stripe-webhook-demo`), not live Stripe production traffic.
- No merge or deploy; draft PR only. Human review remains required.
- This run used an authorized existing GitHub user token/session; interactive browser OAuth was previously exercised separately and remains covered by auth tests.
- Real customer repository/provider production change validation is still pending.
