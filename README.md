# Inifore

Inifore detects provider API contract changes, finds affected code in a customer repo, applies a fix with an agent, verifies the fix independently, and packages a draft PR only when the fix is proven.

> **Architecture: frozen.** Inifore runs as an independent persistent backend daemon with a versioned JSON API + SSE, a replaceable web client (React + Vite, built to `frontend/dist`), and an API-only CLI. The legacy SSR application has been removed. Work now focuses on product functionality and reliability within this architecture; see [docs/architecture.md](docs/architecture.md) for the contract, boundaries, and change policy.

## 1. What it is

- **Problem:** provider API/webhook changes break customer code; changelogs are easy to miss.
- **Goal:** “Dependabot for APIs” / self-maintaining API integrations (YC RFS: *Self-Maintaining APIs*): when a provider ships a breaking change (or safe new feature), scan the codebase, identify affected usage, apply the fix, and open a PR.
- **Safety model:** Inifore never trusts the agent’s claim. Deterministic evidence is collected by the engine; the agent edits; proof gates decide.

## 2. How it works

1. **Scan / discover** — find third-party API/SDK/webhook usage and provider sources (`src/scan.ts`, `src/detectors/*`, `src/discovery/*`).
2. **Capture contracts** — record what code reads at call sites (`src/contract/capture.ts`).
3. **Detect change** — watch spec/changelog sources, store before/after evidence, diff (`src/observer/*`).
4. **Map impact** — bind changed contract fields to affected source locations (`src/contract/match.ts`).
5. **Remediate** — agent investigates and patches source/tests via shell agent or real-model tool loop (`src/agent/*`, `src/backend/pipeline/remediate.ts`).
6. **Prove independently** — red/green/conformance + test-integrity gates (`src/agent/gateRun.ts`, `src/agent/loop.ts`). Unproven fixes are blocked.
7. **Deliver** — local PR package / draft PR creation path (`src/pr.ts`, `src/backend/pipeline/pullRequest.ts`). Human review required; never auto-merge/deploy.

## 3. Current implementation status

| Capability | Status | Notes |
|---|---|---|
| API usage scan + contract capture | Implemented | Static/heuristic; misses dynamic/indirect dataflow (see `LIMITATIONS.md`). |
| Provider source discovery / watch config | Implemented (partial coverage) | Built-in rules for Stripe/GitHub/Slack; others need `.iniforerc.json`. |
| Spec/changelog diff + baseline evidence | Implemented | Structured spec diff proven; prose changelog cannot bind to code fields without structured encoding. |
| Impact mapping to source | Implemented | Deterministic field/provider matching; known false-negative boundaries documented by tests. |
| Agent investigation/remediation engine | Implemented | Shell-agent and native LLM tool-loop paths exist. |
| Real model web/CLI wiring | Implemented | Uses `OPENAI_API_KEY` + `OPENAI_BASE_URL` + `OPENAI_MODEL` (OpenAI-compatible; Cloudflare supported). No fake-model fallback. |
| Independent proof gates (red/green/conformance/integrity) | Implemented | Blocks unproven/bad fixes. Gates are scoped, not live-production proof. |
| PR packaging / refusal on unproven | Implemented | Local PR preview + refusal tested. |
| GitHub App connect/clone/draft PR | **Proven live (2026-12-28)** | Connected `NalinDalal/inifore-acceptance-fixture`, cloned via installation token, remediated with real agent, opened draft PR #5. Interactive browser OAuth remains covered by auth tests. |
| Real-agent Phase 5 webhook remediation (product API) | **Proven (2026-12-28)** | Backend API run with `opencode run` produced source + regression test changes; all gates passed. Automated in `test/api-webhook-e2e.test.ts`. |
| External developer end-to-end workflow | Not proven | No independent outside-developer run. |
| Automatic provider monitoring | Out of MVP scope (manual scan acceptable) | Polling/autopilot flags exist but not validated as product workflow. |

## 4. MVP acceptance status

| Criterion | Status | Evidence |
|---|---|---|
| API change detection (Stripe webhook, controlled) | PASS | Phase 5 fixture: 1 breaking schema event detected. |
| Source impact identification | PASS | Impact bound to `src/webhook.mjs:16` (`requirements.errors`). |
| Real-model remediation (Phase 5 webhook) | **FAIL (latest run)** | Real model invoked; 0 tool calls; no source/test patch. |
| Source code modification | PASS (controlled fake-model + real-agent product run) | Real-agent run through backend API modified `src/webhook.mjs`. |
| Regression test creation | PASS (controlled fake-model + real-agent product run) | Real-agent run added regression test to `test/webhook.test.mjs`. |
| Independent proof | PASS (engine) | Correct fix proven and bad fix blocked in controlled tests. |
| Bad-fix rejection / no PR on unproven | PASS | Red gate fails, `proven=false`, PR refused. |
| GitHub draft PR (live) | PASS | Draft PR [#5](https://github.com/NalinDalal/inifore-acceptance-fixture/pull/5) created from `inifore/stripe-…` into `stripe-webhook-proof`; `main` untouched. |
| GitHub-connected Stripe flow | PASS | Live connect → clone → detect → impact `src/webhook.mjs:16` → investigate `affected` → remediate `proven` → draft PR with source + test diff. |
| External developer validation | NOT TESTED | — |

## 5. Product verification (2026-12-28, backend API + frontend)

Run against a fresh data directory through the independent backend API and worker, with the static frontend served separately and the configured real agent (`opencode run`, OpenCode default model):

- Connected the Stripe `account.updated` webhook fixture checkout; set `node --test test/webhook.test.mjs`.
- Baseline sync (before spec) → 0 changes; swapped spec to `after.json` → sync detected 1 breaking change (`requirements.errors` now includes `eventually_due` requirements).
- Impact matched to `src/webhook.mjs` (`requirements.errors`).
- Investigation (`opencode run`) → `affected`, confidence `high`, summary explained the misclassification of eventually-due errors as blocked.
- Remediation (`opencode run`) → patched `src/webhook.mjs` and added a regression test in `test/webhook.test.mjs`; gates **red PASS / green PASS / conformance PASS**; `proven=true`.
- `create-pr` on the local checkout refused with 409 (expected; local checkouts cannot open PRs); the reviewable patch is returned as the remediation diff.
- Frontend remained healthy throughout. Cookies/CSRF via the configured frontend origin worked.

Automated product regression: `test/api-webhook-e2e.test.ts` (scripted agent) verifies the same API flow deterministically in `npm test`.

Recorded run: [artifacts/validation/stripe-webhook-proof/](artifacts/validation/stripe-webhook-proof/README.md) contains the sanitized proof (5 hypotheses, change detail, investigation decision, remediation patch, validation gates, and logs). Reproduce with `node scripts/verify-stripe-webhook.mjs`.

### GitHub-connected proof (2026-12-28)

The same flow ran against a real GitHub repository branch with live GitHub APIs:

- Connected `NalinDalal/inifore-acceptance-fixture` at branch `stripe-webhook-proof` through `POST /api/v1/repos` using the owner's live GitHub App installation.
- Inifore cloned the branch, detected the Stripe `account.updated` change, matched `src/webhook.mjs:16`, investigated `affected`/`high`, remediated to `proven` (red/green/conformance PASS), and created a **draft PR** [#5](https://github.com/NalinDalal/inifore-acceptance-fixture/pull/5) from `inifore/stripe-s6lusvxksrdj-3nt6` into `stripe-webhook-proof` with `src/webhook.mjs` and `test/webhook.test.mjs` changes. `main` stayed untouched.
- Recorded run: [artifacts/validation/github-webhook-proof/](artifacts/validation/github-webhook-proof/README.md) (PR metadata, proof JSON, patch, investigation, read-back from GitHub).
- Two product bugs found and fixed during the proof: `/api/v1/repos/available` was shadowed by `/api/v1/repos/:id`; explicit `defaultBranch` on repo connect was ignored. Both covered by tests.

Still not verified here: a real customer repository / production provider change, and an independent external developer session.

## 5a. Earlier Phase 5 real-model result (2026-12-27, local run)

Run: `src/cli-llm.ts` against disposable copy of `examples/stripe-webhook-demo/repo` with real env-configured OpenAI-compatible model (Cloudflare endpoint), `after.json` vs baseline from `before.json`.

- API change detection: **PASS** (1 breaking event, `POST /webhooks/account.updated 200.data.object.requirements.errors`).
- Impact detection: **PASS** (1 impact, `src/webhook.mjs:16 reads .requirements.errors`).
- Real model invocation: **executed**.
- Tool calls: **0** (`tool agent: 0 call(s) in 0 step(s) (no_more_calls)`, both rounds).
- Source-code remediation: **NOT PROVEN** (no source/test changes; changed files were packet/feedback only).
- Independent gates: **red FAIL** (“base HEAD: tests passed — the fix does not change test outcomes”), **green PASS**, **conformance PASS**.
- Result: **`proven=false`, `needsHumanReview=true`, `stopReason=gates_failed`**.
- PR: **not created** (correctly blocked).

Controlled (non-live-model) Phase 5 proof still passes: `node --test --experimental-strip-types test/phase5-webhook.test.ts` (4/4). This proves the engine; it does not prove the selected real model.

## 6. Next milestone

Technical MVP proof is complete (local + GitHub-connected, real agent, proven gates, draft PR). Next is customer validation:

1. Put the recorded proof (local + GitHub draft PR #5) in front of 5–10 developers who have experienced API integration breakages.
2. Run a real design-partner repository / provider change end to end with the real agent and collect feedback on trust, usability, and fix quality.
3. Validate the interactive browser OAuth flow and onboarding with an external developer session.
4. Address only concrete product/reliability issues found in those sessions; architecture stays frozen.

## 7. How to run locally (verified)

**Prereqs:** Node 24+, git, Docker (or a local PostgreSQL 16 server), and the web client's dependencies once per checkout: `npm install --prefix frontend`. The backend's PostgreSQL runtime dependencies (`drizzle-orm`, `pg`) and migration tooling are in the root `package.json`; install them with `npm install` if needed.

Start PostgreSQL first (the backend applies Drizzle migrations on startup and fails fast if it cannot connect):
```bash
docker compose up -d
```
The default `DATABASE_URL` is `postgres://inifore:inifore@127.0.0.1:5432/inifore`; override it in `.env` for another server.
Pool size and every wait are bounded and tunable (`DATABASE_POOL_MAX`, `DATABASE_CONNECT_TIMEOUT_MS`, `DATABASE_IDLE_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS`, `DATABASE_IDLE_TRANSACTION_TIMEOUT_MS`, `DATABASE_QUERY_TIMEOUT_MS`); `GET /api/v1/healthz` reports `ready`, `schema: missing`, `database: unavailable`, or `shutting_down`, and `SIGTERM`/`SIGINT` drain within `INIFORE_SHUTDOWN_TIMEOUT_MS` (default `10000`). See [docs/phase-2b4-postgres-operational-hardening.md](docs/phase-2b4-postgres-operational-hardening.md).

**Easiest way to use Inifore (one command, personal/local mode):**
```bash
npm run app
```
This starts the backend on port `3000` and the frontend on port `5173` together, opens the browser,
and turns on local mode with: local sign-in (no account/API key), local project folders, auto-sync
every 15 minutes, and autopilot (investigate → fix → prove; draft PR for GitHub projects). Existing
environment variables or `.env` values override these defaults. Use `INIFORE_NO_OPEN=1 npm run app`
to skip opening a browser.

1. Click **Continue on this computer**.
2. Open **Repositories** and paste a project folder path (or connect GitHub).
3. Inifore scans it automatically. When a provider change affects the code, Inifore investigates, fixes,
   and proves it automatically; review the patch or draft PR in the UI.

For non-Node projects, set the project test command in the repository's **Project settings**
(for example `pytest` or `go test ./...`) so proof gates use the right test suite.

**Separate processes (development):**
```bash
npm run dev            # backend on :3000 + Vite dev server on :5173 (proxies /api)
npm run dev:backend    # API daemon only on http://127.0.0.1:3000
npm run dev:frontend   # Vite dev server only on http://127.0.0.1:5173 (proxies /api to backend)
npm run frontend:build # build the web client to frontend/dist (`npm run app` does this for you)
npm run cli -- dashboard   # API-only CLI client (default http://127.0.0.1:3000)
```
Environment files are optional; scripts load `.env` when present with `--env-file-if-exists`. Use `?api=http://host:port` on the frontend URL to point at a different backend.
The backend owns the PostgreSQL database (Drizzle migrations applied on
startup), GitHub/OAuth, AI credentials, worker, scheduler and SSE events. The
web client and CLI are replaceable API clients; stopping or restarting either
never stops the backend. See [docs/architecture.md](docs/architecture.md).

**Tests and demos:**
```bash
npm test                                                                 # full test suite against PostgreSQL (no live API)
npm run demo -- --scenario success --out artifacts/demo                  # MVP demo harness
npm run demo -- --scenario failure --out artifacts/demo
```
Backend tests create and drop temporary `inifore_test_*` PostgreSQL databases on the server at `DATABASE_URL` (or `TEST_DATABASE_ADMIN_URL`), exercising real migrations and queries against PostgreSQL. Keep `docker compose up -d` running before `npm test`.

### Migrating a legacy SQLite database (Phase 2B.2)

Inifore's runtime is PostgreSQL-only. An explicit offline operator command imports **one** legacy SQLite database into an empty PostgreSQL destination:

```bash
docker compose up -d
npm run migrate:sqlite -- --source /path/to/legacy.db \
  --database-url postgres://inifore:inifore@127.0.0.1:5432/inifore \
  --report /tmp/inifore-migration-report.json
```

`--database-url` defaults to `DATABASE_URL` (or `.env`); `--report` is optional but recommended. The command applies pending Drizzle migrations to the destination before importing. See `--help` for options.

- **Supported sources and source selection.** The historical SQLite files are `.inifore/web/inifore.db`, `.inifore/live/inifore.db`, and `.inifore/web/inifore.db`; they are separate installations, not mergeable snapshots. You must pass exactly one `--source`. The importer has no automatic multi-source merge mode.
- **Prerequisites.** A reachable PostgreSQL 16 server (or `docker compose up -d`) and a destination database the configured user can migrate/create tables in. The destination must contain no rows in any public table.
- **Safety guarantees.** The SQLite source is opened read-only (`query_only`) inside a read transaction and its database file is never written, deleted, renamed, or vacuumed; the command hashes it before and after. For WAL-mode sources SQLite may create or use transient `-wal`/`-shm` sidecar files, without changing the database file contents. All inserts, row/value checks, foreign-key/uniqueness validation, and sequence handling run in one PostgreSQL transaction with table locks. Any error rolls back the whole import.
- **Non-empty destination.** If any public destination table already has rows, the import stops before writing with a `destination_not_empty` conflict naming the tables/counts. It never truncates, drops, or overwrites destination data.
- **Report interpretation.** The JSON report and stdout list the selected source (path, size, SHA-256, read-only status), credential-free destination (host/port/database), every destination table with status (`migrated`, `not_applicable` = absent from source, or `not_migrated` with reason), per-table source/migrated row counts, explicitly excluded legacy columns with non-null row counts (`jobs.actor`, `remediations.log_path`), validation checks, sequence before/after state, warnings, and errors. Secrets, raw row values, credentials, and database URLs are never included; sensitive row keys are redacted. Exit code is `0` only when the commit succeeded and every required validation passed (report file written when requested); otherwise `1`. Never treat a failed report as success.
- **Limitations.** Only one SQLite source can be imported per run; there is no merging. Unknown source tables or columns other than the two documented legacy exclusions are errors. Conversions are strict (ISO timestamps with timezone, valid JSON, SQLite `0`/`1` booleans, signed 32-bit integers, exact `numeric(14,6)` values with no silent rounding); fix reported source data rather than expecting coercion. Missing source tables are reported not applicable rather than created. Unowned PostgreSQL sequences are reported and left unchanged. A source modified concurrently during import produces a warning; stop writers before running the command.
- **Recovery after failure.** A failed or aborted run leaves the destination empty/unchanged, so fix the reported source or configuration problem and rerun the same command. After a successful import, rerunning against the same destination stops on the non-empty conflict; do not delete/truncate destination rows or edit the original SQLite file. Keep the report with the deployment record.

Full pre-implementation source/schema findings and table-by-table coverage are in [docs/phase-2b2-sqlite-migration-audit.md](docs/phase-2b2-sqlite-migration-audit.md). The production cutover runbook (backup/restore, write quiescence, cutover checks, recovery, and operator checklist) is in [docs/phase-2b3-production-cutover.md](docs/phase-2b3-production-cutover.md).

**Real-model Phase 5 webhook run (disposable copy; requires exported OPENAI_* env vars):**
```bash
# prepare disposable repo + baseline/contracts, then:
node --experimental-strip-types src/cli-llm.ts /tmp/dl-phase5-live \
  --watch=http://127.0.0.1:<port>/spec.json --watch-only \
  --baseline /tmp/dl-phase5-live/.inifore/baseline.json \
  --base HEAD --test "node --test test/webhook.test.mjs" \
  --allow-dirty --max-rounds 2 --model "$OPENAI_MODEL"
```
Use the exact safe procedure in [DEMO-RUNBOOK.md](DEMO-RUNBOOK.md) (serves local spec, swaps before/after, captures redacted log). Do not print secrets.

**Useful lower-level commands:**
```bash
node --experimental-strip-types src/cli.ts init <repo> --baseline
node --experimental-strip-types src/cli.ts demo --scenario success --out artifacts/demo
node --experimental-strip-types scripts/demo-e2e.mjs
```

## 8. Known limitations (verified)

- Static/heuristic discovery and line-based contract capture miss dynamic/indirect dataflow and aliases (false negatives possible).
- Prose changelog → affected code binding is incomplete; structured spec/encoding required for deterministic impact.
- Proof gates are scoped (red/green/conformance + test integrity). They do **not** prove live API behavior, type safety, or production safety.
- The earlier OpenAI-compatible model attempt made 0 tool calls; the product API flow is now proven with the configured OpenCode agent (see section 5), but model reliability across providers is not generally validated.
- GitHub-connected detect → remediate → draft PR is verified live on the owner-approved `inifore-acceptance-fixture` branch (PR #5); arbitrary customer repos and live Stripe production traffic are not yet validated.
- Automatic monitoring exists (scheduler + autopilot, on by default in `npm run app`) but long-running live provider monitoring has not yet been validated with an external customer.
- Human review required. Never auto-merge/deploy.

Details: [LIMITATIONS.md](LIMITATIONS.md).

## 9. Documentation index

- [DEMO-RUNBOOK.md](DEMO-RUNBOOK.md) — browser/local runbook and real-model/GitHub demo sequence.
- [WEB.md](WEB.md) — web app, GitHub App setup, runner mode, operations.
- [ARCHITECTURE.md](ARCHITECTURE.md) — system design.
- [LIMITATIONS.md](LIMITATIONS.md) — verified limits/caveats.
- [ACCEPTANCE-SUMMARY.md](ACCEPTANCE-SUMMARY.md) — current acceptance snapshot.
- [COSTS.md](COSTS.md) — cost notes.
- [AGENTS.md](AGENTS.md) — repo working rules.
- [DEMO.md](DEMO.md) — controlled synthetic Stripe demo.
- [GITHUB-INTEGRATION-REPORT.md](GITHUB-INTEGRATION-REPORT.md) — GitHub integration inspection notes (historical).
- [docs/ux-audit.md](docs/ux-audit.md) — UI/UX audit: actual vs intended behavior and fixes.
- [docs/phase-2b2-sqlite-migration-audit.md](docs/phase-2b2-sqlite-migration-audit.md) — legacy SQLite source inspection, schema mapping, exclusions, and migration tooling safety design.
- [docs/phase-2b3-production-cutover.md](docs/phase-2b3-production-cutover.md) — production migration and cutover runbook: prerequisites, backups/restore verification, import, health checks, recovery, and operator checklist.
- [docs/phase-2b4-postgres-operational-hardening.md](docs/phase-2b4-postgres-operational-hardening.md) — PostgreSQL operational hardening: pool/timeout bounds, health contract, transaction safety, structured logs, shutdown semantics, and Docker defaults.
- [artifacts/validation/](artifacts/validation/README.md) — validation evidence (Phase 5 record, before/after, failures, metrics).
- [examples/stripe-webhook-demo/README.md](examples/stripe-webhook-demo/README.md) — Phase 5 webhook fixture source/evidence.
