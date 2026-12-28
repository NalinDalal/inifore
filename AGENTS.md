# AGENTS.md

Read this before changing inifore.

## Architecture freeze

The architecture is **frozen** and accepted. Do not restructure it without a concrete requirement or reproducible defect.

Preserve:

- Independent persistent backend daemon (`src/backend/main.ts`)
- Versioned HTTP API (`/api/v1/*`) plus SSE events
- Replaceable clients: static web UI (`frontend/index.html` + `src/frontend/main.ts`) and API-only CLI (`src/cli-api.ts`)
- Backend-owned database, workers, scheduler, and recovery
- No legacy SSR application (`src/web/` is gone and must not return)

Going forward:

1. Focus on product functionality and reliability.
2. Change architecture only when a real requirement or reproducible defect justifies it.
3. Preserve existing API contracts and backward compatibility where possible.
4. Add tests for every new capability; keep architecture-boundary tests in the normal suite.
5. Keep frontend/CLI and backend boundaries enforced (no client imports of backend implementation, no client-side DB or secrets).
6. Do not rewrite working systems for stylistic reasons.

See `docs/architecture.md` for the canonical architecture, API contract, and enforced boundaries.

## Ground rules

1. **Zero runtime dependencies.** Node's standard library only. TypeScript runs through Node's own type stripping, so there is no build step and no `node_modules`. A new dependency is a design failure here.
2. **One detector, one file.** Each consumption pattern in `src/detectors/` owns one file and exports one function. Add a pattern by adding a file and one line in `src/detectors/index.ts`.
3. **Detectors are pure.** `(files: readonly SourceFile[]) => Finding[]`. No filesystem access, no network, no clock. That is what makes them testable in milliseconds.
4. **Findings must be evidence.** Every finding carries `file:line` and the source line it came from. An unsourced claim is not a finding.
5. **Noise is a bug.** Doc links, lockfiles, fixture hosts, and prose mentions of `fetch` have all shipped as false positives. If a scan of a real repo looks inflated, fix the filter and add a test for it.

## Conventions

- Files and functions camelCase, types PascalCase, constants UPPER_SNAKE_CASE.
- No `any`, no type assertions. Narrow unknown values with type guards.
- Early returns over nesting, options objects over long parameter lists.
- Comments explain why, not what.

## Verify before you commit

```bash
npm test          # must stay green
node src/cli.ts ~/nerdbot            # scan a real repo, read the output for noise
node src/contract.ts ~/nerdbot --out /tmp/c   # contracts on a real repo, read for noise
node src/observe.ts . --watch=https://petstore.swagger.io/v2/swagger.json --baseline /tmp/b.json --update
```

End to end proof lives in `~/zendesk-asset-demo`: a real Zendesk breaking change (purchase_cost number to object, 2026-08-06), its spec served locally, and a fix derived only from the IMPACT lines. With `node specs/serve.mjs` running there and the baseline at the old spec:

```bash
node src/brief.ts ~/zendesk-asset-demo --watch=http://127.0.0.1:8899/spec.json              # 1 task, 7 breaking changes
node src/prove.ts ~/zendesk-asset-demo --watch=http://127.0.0.1:8899/spec.json --base 67937ba # PROVEN (3/3 gates)
node src/fix.ts /tmp/zdemo --watch=http://127.0.0.1:8899/spec.json --agent "opencode run" --base 67937ba --test "node --test test/" --allow-dirty
```

## Roadmap state

Steps 1 (initializer), 2 (observer), and 3 (contract capture) are shipped. Step 4 (agent gate) is shipped: `brief` builds the fix brief, `prove` runs the red/green/conformance gates, and the pure logic lives in `src/agent/` with the CLIs kept thin. Step 5 (remediation loop) is shipped: `fix` writes an evidence packet (acceptance criteria established before implementation), runs an external agent command, feeds failures back, and requires red/green/conformance + test-integrity proof before claiming success. The agent never grades its own work. Step 6 (delivery) is shipped: `pr` refuses unless remediation is proven, commits only changed files on a new branch, writes a PR body with gates/caveats, and only opens a PR with `--create` when gh+remote exist. Never merge.

Fix-loop rules: inifore never calls an LLM (zero-dep); the agent is an external command. The packet is the verification-before-implementation contract. The red gate must restore every file it reverts, even when the test run fails. If correctness cannot be established, report it as unverified — never claim proven.

Observer rules: diff functions are pure and never touch the network, only `src/observer/fetchSource.ts` does. The baseline is written by the CLI, never by `observe()`, so a test can assert on the result without touching disk.

Contract rules: capture is line based and pure, no parser. Relative paths like `/chat/completions` carry no provider, so attribution falls back to the file; when both sides are unknown the join still binds, when both are known they must agree.

Architecture (frozen; see the Architecture freeze section above): an independent backend daemon (`src/backend/`) owns the database, GitHub/OAuth, AI credentials, engine, worker, scheduler, recovery, and SSE; it serves JSON only. The web UI (`frontend/index.html` served by `src/frontend/main.ts`) and CLI (`src/cli-api.ts`) are replaceable API clients that never import backend implementation code. The legacy SSR application (`src/web/`) has been removed; do not reintroduce it. The acceptance test in `test/api-e2e.test.ts` runs the whole path through the backend API with a real checkout and a locally served spec; live GitHub install/OAuth/PR creation is implemented but not yet verified against GitHub itself (no App credentials in this environment). See `docs/architecture.md`.

Backend rules: the backend layer never re-implements detection, matching, or proof — it calls `src/scan.ts`, `src/contract/`, `src/agent/`, and the existing CLIs' modules. Every query is scoped by `user_id`; an id alone must never reach another account's data. Jobs are durable rows: sync and PR refresh may retry, investigation/remediation/PR creation are one-shot, and a startup recovery must mark interrupted one-shot work failed rather than phantom-running. Never report success before the gates return proven. Local auth and local repositories are opt-in via `INIFORE_ALLOW_LOCAL_AUTH` / `INIFORE_ALLOW_LOCAL_REPOS` (legacy `DRIFTLOCK_*` fallback) and must stay off in production. GitHub webhooks are rejected without a valid HMAC, and OAuth tokens are encrypted at rest with `INIFORE_SECRET` (legacy `DRIFTLOCK_SECRET`).
