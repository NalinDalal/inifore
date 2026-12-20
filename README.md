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

### Ephemeral runner mode

The server owns provider polling, evidence, contracts, triage, jobs, and UI. Remediation can instead be dispatched to a disposable runner (GitHub Actions, Blacksmith, or a hosted runner pool) so customer code and agent execution never run on the control-plane server:

```text
provider change -> server detects + triages -> dispatch_runner job
  -> runner: pinned checkout -> runFix (agent + red/green/conformance) -> branch + patch
  -> signed callback -> server updates remediation to proven / not_proven / failed
```

Configure dispatch on the server:

```bash
DRIFTLOCK_RUNNER_URL=https://runner-pool.example.com/jobs   # direct HTTP runner endpoint
# or dispatch via GitHub repository_dispatch (needs GitHub App credentials):
DRIFTLOCK_RUNNER_GITHUB_REPO=owner/repo
```

Copy [examples/runner/driftlock-runner.yml](examples/runner/driftlock-runner.yml) to `.github/workflows/driftlock-runner.yml` in the repository (or a central runner repo). Each job carries a pinned commit, the pre-change baseline and contracts, a short-lived per-job token, and a callback URL:

- `GET /api/runner/jobs/:id` returns the full job only for the matching per-job token.
- `POST /api/runner/callback` verifies the HMAC-SHA256 signature over the raw body using a token derived from `DRIFTLOCK_SECRET`; the master secret never leaves the server.
- The runner CLI executes or fetches a job:

```bash
node src/runner.ts run-job --job job.json --workdir . --result-out result.json
node src/runner.ts run-job --job-url "$DRIFTLOCK_JOB_URL" --job-token "$DRIFTLOCK_JOB_TOKEN" --workdir .
```

The result envelope includes the proof report, changed files, patch, branch, and optional draft PR URL. A callback that claims success without `report.proven` is downgraded to `not_proven`, never trusted.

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

Working E2E demo (scripted and real-agent), one-command `init` install, ephemeral runner protocol with signed callbacks (simulated locally), and 147 passing tests. Real-repo, live-GitHub-PR, and live runner-workflow production validation still outstanding; see [LIMITATIONS.md](LIMITATIONS.md).

## Docs

- [DEMO.md](DEMO.md)
- [WEB.md](WEB.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [COSTS.md](COSTS.md)
- [LIMITATIONS.md](LIMITATIONS.md)
