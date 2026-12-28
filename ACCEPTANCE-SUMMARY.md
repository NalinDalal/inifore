# Acceptance Summary (current)

**Date:** 2026-12-28  
**Repo:** `NalinDalal/inifore` (local workspace)  
**MVP status:** Technical MVP proven end to end (local + live GitHub-connected); customer validation with 5–10 developers not yet done

## Proven

- Full test suite: `npm test` → **267 pass, 0 fail, 1 skipped** (opt-in live LLM test).
- Architecture completion: legacy SSR removed; independent backend daemon, static web client, API-only CLI, versioned API, SSE, crash recovery, process independence, and architecture-boundary tests all pass.
- Product API flow on the Stripe webhook fixture (real agent, 2026-12-28): connect repo → sync before/after specs → breaking change detected (`account.updated` / `requirements.errors`) → impact matched to `src/webhook.mjs:16` → investigation classified `affected` with explanation → remediation patched `src/webhook.mjs` + regression test → red/green/conformance all passed (`proven=true`) → local PR refused as designed (409), reviewable patch returned → frontend stayed healthy.
- **Live GitHub-connected proof (2026-12-28):** connected `NalinDalal/driftlock-acceptance-fixture` branch `stripe-webhook-proof` through the backend API using the live GitHub App installation; cloned via installation token; same Stripe detection → impact → investigation → remediation → proof; created **draft PR [#5](https://github.com/NalinDalal/driftlock-acceptance-fixture/pull/5)** with `src/webhook.mjs` and `test/webhook.test.mjs` changes; `main` untouched.
- Phase 5 Stripe webhook (controlled, scripted agent): detect → impact (`src/webhook.mjs`, `requirements.errors`) → source + regression tests → `red/green/conformance` proven; bad fix blocked (`gates_failed`) and PR refused. (`test/phase5-webhook.test.ts`)
- Same webhook product flow automated through the backend API: `test/api-webhook-e2e.test.ts`.
- API e2e on the Stripe invoice fixture: `test/api-e2e.test.ts`.
- PR preview/refusal: unproven remediation cannot produce a PR.
- Product fixes found by the GitHub proof: static `/api/v1/repos/available` route no longer shadowed by `/api/v1/repos/:id`; explicit `defaultBranch` on repo connect is honored; change detail reports the exact field line; tests added.

## Earlier real-model attempt (2026-12-27)

- Drift detection: PASS. Impact detection: PASS.
- OpenAI-compatible model invocation executed but made 0 tool calls; no source/test changes; result `proven=false`. No PR created. Historical record only.

## Not proven / blocked

- Real customer repository / real provider production change with a real agent.
- Independent external developer end-to-end workflow (concierge design-partner run) with 5–10 developers.
- Model reliability across providers beyond the configured OpenCode agent.
- Live Stripe production traffic (the proof uses a machine-readable encoding of the documented Stripe change).

## Evidence

- [README.md](README.md) — current status and run commands.
- [docs/architecture.md](docs/architecture.md) — frozen architecture, API contract, boundaries.
- [artifacts/validation/stripe-webhook-proof/README.md](artifacts/validation/stripe-webhook-proof/README.md) — recorded local Stripe webhook product proof run (5 hypotheses + remediation patch + logs).
- [artifacts/validation/github-webhook-proof/README.md](artifacts/validation/github-webhook-proof/README.md) — recorded live GitHub-connected proof run (draft PR #5, patch, PR metadata, investigation).
- [artifacts/validation/phase5-execution-record.md](artifacts/validation/phase5-execution-record.md) — Phase 5 controlled record.
- [LIMITATIONS.md](LIMITATIONS.md) — verified limits.
