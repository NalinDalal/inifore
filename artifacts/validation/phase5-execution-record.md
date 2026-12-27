# Phase 5 Execution Record (including failures and blockers)

Date: 2026-12-27

## Provider change (documented, real)

- Source: https://docs.stripe.com/changelog/dahlia/2026-07-29/shows-errors-for-eventually-due-requirements
- Behavior: `requirements.errors` and `future_requirements.errors` can now include errors for `eventually_due` requirements; previously only `currently_due`/`past_due`.
- Application semantics adopted in the fixture: an eventually-due error must **not** automatically mark the account blocked, and must **not** be discarded; it is surfaced as `eventuallyDueErrors` alongside `blockingErrors` and full `errors`.
- Local encoding: `examples/stripe-webhook-demo/specs/{before,after}.json` (harness encoding of the documented behavior, not an official Stripe spec); changelog prose excerpts also included.

## Controlled-fixture end-to-end results (real detection/impact/tools/proof; deterministic fake model)

Command: `node --test --experimental-strip-types test/phase5-webhook.test.ts` → 4 pass / 0 fail, exit 0.

1. Detection + impact: 1 breaking `schema` event `POST /webhooks/account.updated 200.data.object.requirements.errors` → `src/webhook.mjs:16` reading `.requirements.errors` (field confidence).
2. Scenario A (correct): `read_file` ×2 → `apply_patch` ×2 (source + 3 regression tests covering eventually-due-only, currently-due-only, and mixed errors) → `git_diff` → `red PASS`, `green PASS`, `conformance PASS`, `proven=true`; local PR preview generated with source evidence and impacted line.
3. Scenario B (incorrect): source patched without regression test → `red FAIL`, `green PASS`, `conformance PASS`, `proven=false`, `stopReason=gates_failed`; `src/pr.ts` refused.
4. Prose changelog path: breaking event detected, **0 impacts** — concrete uncovered gap (prose cannot bind to source fields yet).

## Live model validation — NOT performed on Phase 5 fixture

- The Cloudflare API token previously posted in plaintext was **not reused** and **not rotated by this harness** (requires Cloudflare dashboard). No unexposed credential is available in this environment.
- Phase 4.5 live results (on the older Stripe invoice fixture, with the now-compromised token, before rotation) are recorded separately: `@cf/zai-org/glm-4.7-flash` → `proven` (20,378 input / 1,655 output tokens); `@cf/openai/gpt-oss-20b` → `gates_failed` (15,088 / 2,101); `@cf/google/gemma-4-26b-a4b-it` → `gates_failed`, hit output length limit (13,952 / 5,940).
- **Blocker:** fresh credential required to run the exact Phase 5 webhook fixture with a live model.

## GitHub delivery — NOT validated live

- Local branch + `pr.md` preview verified (`src/pr.ts`, no `--create`), and `src/pr.ts` refuses when not proven.
- Web GitHub App draft PR implementation (`src/web/pipeline/pullRequest.ts`, `src/web/github.ts`) exists but is unverified against GitHub: no App credentials or test repository. No PR was created or pushed.

## Full suite

`npm test` → 213 pass / 0 fail / 1 skipped (opt-in live test), exit 0.

## Next actions (owner-gated)

1. Rotate exposed Cloudflare token in Cloudflare dashboard; set fresh `CLOUDFLARE_API_TOKEN` / `OPENAI_API_KEY` + `OPENAI_BASE_URL` env vars.
2. Run Phase 5 fixture with live Cloudflare model and preserve the execution record.
3. Validate GitHub App draft PR in an owner-approved test repository.
4. Concierge design-partner workflow on a real repository.
