# DriftLock (inifore)

DriftLock detects provider API changes, determines how they affect your codebase, and proposes verified fixes before they become production problems.

It is a harness: deterministic systems collect evidence and enforce safety; agents interpret and act.

## What it does

1. Scans a repo for third-party API usage (HTTP/SDK/webhooks/GraphQL/etc.).
2. Captures call-site contracts (what code reads).
3. Watches provider specs/changelogs/docs/releases and records before/after evidence.
4. Triages and investigates impact with an external agent (OpenCode or any command).
5. Triggers remediation only for `affected` decisions.
6. Proves fixes with deterministic gates (red/green/conformance) before packaging a reviewable PR artifact.

Human review is required. DriftLock never silently merges or deploys.

## Install in a repository

```bash
node src/cli.ts init <repo> --baseline   # or: npm run init -- <repo> --baseline
```

`init` scans the repo, captures call-site contracts, discovers a provider source for every recognized/detected provider (with `.driftlockrc.json` overrides), and writes everything later CLIs and the web app need:

- `.driftlock/inventory.json` + `inventory.md` — third-party API usage, with recognized providers grouped and unrecognized hosts/SDK packages listed as `(unrecognized)`
- `.driftlock/contracts.json` — call-site contracts
- `.driftlock/discovery.json` — resolved sources, resolutions/confidence, and unresolved providers with actionable reasons
- `.driftlock/watch.json` — watch list consumed by `observe`
- `.driftlock/baseline.json` — optional, written when `--baseline` is passed

Declare sources for providers without a built-in spec/registry guess in `.driftlockrc.json`:

```json
{
  "sources": [
    { "provider": "Acme", "kind": "spec", "url": "https://api.acme.com/openapi.json" }
  ]
}
```

## Quick demo (zero-upfront-cost, reproducible)

```bash
node --experimental-strip-types scripts/demo-e2e.mjs
```

This runs a synthetic Stripe invoice API change end-to-end and writes artifacts to `examples/stripe-demo/artifacts/`.
Pass a real agent for remediation:

```bash
node --experimental-strip-types scripts/demo-e2e.mjs --agent "opencode run -m google/gemini-3-flash-preview --auto"
```

See [DEMO.md](DEMO.md).

## Web app

The same engine behind a browser workspace: sign in, connect a repository, read the change feed and investigation, review proof, and open a draft pull request.

```bash
npm run web        # node src/web/server.ts
```

For a local evaluation, set `DRIFTLOCK_ALLOW_LOCAL_AUTH=1` and `DRIFTLOCK_ALLOW_LOCAL_REPOS=1`. Real installs and pull requests need the GitHub App variables listed in [WEB.md](WEB.md), which also documents the exact App permissions, the durable job model, and what is verified versus not yet verified against live GitHub.

## Core commands

```bash
node src/cli.ts <repo> --out .driftlock                 # scan inventory
node src/contract.ts <repo> --out .driftlock            # capture contracts
node src/observe.ts <repo> --watch=<spec-url> --watch-only --update --baseline .driftlock/baseline.json
node src/observe.ts <repo> --watch=<spec-url> --watch-only --baseline .driftlock/baseline.json --out .driftlock
node src/brief.ts <repo> --watch=<spec-url> --watch-only --baseline .driftlock/baseline.json --out .driftlock
node src/prove.ts <repo> --watch=<spec-url> --watch-only --baseline .driftlock/baseline.json --base <rev> --test "npm test"
node src/fix.ts <repo> --watch=<spec-url> --watch-only --baseline .driftlock/baseline.json --agent "opencode run -m <model>" --base <rev> --test "npm test"
node src/pr.ts <repo> --base <rev>                       # packages proven remediation only
```

Observer 2.0 (agentic control plane over deterministic evidence):

```bash
node src/ingest.ts --provider=Stripe --state .driftlock/observer/state.json --events .driftlock/observer/change-events.json
node src/investigate.ts --events .driftlock/observer/change-events.json --repos .driftlock/observer/repos.json --agent "opencode run -m google/gemini-3-flash-preview --auto"
node src/agentic.ts --events .driftlock/observer/change-events.json --repos .driftlock/observer/repos.json --agent "opencode run -m google/gemini-3-flash-preview --auto" --model google/gemini-3-flash-preview
# add --remediate --test "npm test" --base HEAD to invoke existing harness for affected decisions only
```

## Safety model

- No LLM calls inside DriftLock.
- Agents do not grade their own work.
- `affected`-only remediation gate.
- Proof required before PR packaging.
- No silent merge/deploy; human review required.

## Status

Working E2E demo (scripted and real-agent), one-command `init` install, and 142 passing tests. Real-repo and live-GitHub-PR production validation still outstanding; see [LIMITATIONS.md](LIMITATIONS.md).

## Docs

- [DEMO.md](DEMO.md)
- [WEB.md](WEB.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [COSTS.md](COSTS.md)
- [LIMITATIONS.md](LIMITATIONS.md)
