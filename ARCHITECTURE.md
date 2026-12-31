# Architecture

> **Status: frozen.** The canonical process/API architecture is documented in [docs/architecture.md](docs/architecture.md): an independent backend daemon owns state and execution, and web/CLI clients are replaceable API clients. This file covers the detection, evidence, and proof engine inside that architecture. Do not restructure the process architecture without a concrete requirement or reproducible defect.

Inifore is a harness: deterministic systems collect evidence and enforce safety; agents interpret and act.

```text
Provider sources (changelog/spec/docs/releases)
        |
        v
Deterministic ingestion  ->  timestamped snapshots + dedup + before/after drift evidence
        |
        v
Agentic triage (optional) ->  prioritize events (grounded in evidence; fallback to deterministic)
        |
        v
Agentic investigation     ->  repo decision: affected / potentially_affected / not_affected
        |                        (writes decision JSON + cites evidence)
        v
Deterministic gate        ->  ONLY affected may trigger remediation
        |
        v
Agentic remediation       ->  external agent edits code/tests from evidence packet
        |
        v
Deterministic proof       ->  red (base fails) / green (fix passes) / conformance (spec)
        |
        v
Reviewable delivery       ->  local branch + PR body artifact; no silent merge/deploy
```

## Trust boundary

**Deterministic (source of truth / safety):**
- Source fetching, raw snapshot storage, content-hash dedup, before/after evidence.
- Structural spec diff and changelog/text diff extraction.
- Contract capture and impact matching (evidence, not the only signal).
- Investigation decision schema validation and affected-only gate.
- Fix proof gates: red/green/conformance + test-integrity check.
- PR packaging refuses unless remediation is proven.

**Agentic (reasoning / action):**
- Triage/prioritization of change events.
- Repo investigation/localization (which files/paths are affected).
- Patch authoring and test updates.

Agents never grade their own work. A structurally valid but wrong decision is still a risk (see LIMITATIONS).

## Key modules

- `src/observer/` - source registry, fetch, baseline, spec/text diff, evidence snapshots, ingest, normalized change events.
- `src/agent/` - brief/packet/proof/fix loop/gate orchestration/investigation/triage helpers.
- `src/contract/` - call-site contract capture and drift-to-contract matching.
- `src/agentic.ts` - agentic control plane (ingest -> triage -> investigate -> affected-only remediate).
- `src/fix.ts`, `src/prove.ts`, `src/pr.ts` - existing remediation/proof/delivery harness (unchanged boundary).
- `src/runner.ts`, `src/runner/` - runner protocol: signed job contract, execution (`runJob`), dispatch and signed callback (`protocol.ts`, `dispatch.ts`).
- `src/backend/` - independent backend daemon: provider sync, evidence, triage jobs, GitHub App, AI credentials, durable jobs, scheduler, SSE; can dispatch remediation to ephemeral runners (`dispatch_runner`) that report back through signed callbacks.
- `frontend/` - React + TypeScript + Vite web client (own `frontend/package.json`), built to `frontend/dist` and served by `frontend/server.ts` (or by the Vite dev server in development); served separately from the backend.
- `src/cli-api.ts` - API-only CLI client.

## Safety rules

- No LLM calls inside Inifore.
- No silent merge/deploy.
- Human review required before merge.
- Failed investigations do not trigger remediation.
- Raw evidence and agent logs are preserved for debugging.
