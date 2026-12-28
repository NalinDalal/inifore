# Limitations (current)

## Not production-proven

- Agentic localization is **not** production-validated. Real-agent blind benchmark (Gemini 3 Flash via OpenCode) scored 3/3 on a small synthetic set (direct, indirect helper, unrelated same-name). This is encouraging but not statistically meaningful. A real-agent (OpenCode) run of the synthetic Stripe demo completed with red/green/conformance proof; still not production-validated.
- A product API end-to-end run on the local Stripe webhook fixture and a live GitHub-connected run on `NalinDalal/driftlock-acceptance-fixture` (draft PR #5, 2026-12-28) with the configured OpenCode agent reached `proven=true`. No real customer repository / real provider production change with a real agent has been completed as a design-partner artifact.
- Automated runtime/telemetry monitoring is not implemented (runtime is a supported evidence signal via manual ingestion only).

## Known technical limits

- **API discovery is static/heuristic and confidence-scored.** `scan`/`endpoints` now emit normalized integrations with `definite|probable|unresolved` confidence, direction, redacted evidence, and duplicate grouping. It still misses dynamic/indirect usage (runtime-built URLs, wrapper/call-graph flows, unsupported language patterns). Fixture-based discovery validation exists for Node/TS, Python, and Go (`npm run test:discovery`); it is not proof of full coverage.
- **Static contract capture is line-based** (regex). It can miss indirect dataflow/aliases across helpers. Investigation can localize affected files beyond deterministic matches, and remediation can proceed from investigation evidence, but agent localization quality is not production-validated at scale.
- **Provider/spec matching can be noisy/mismatched.** Repo provider rollup may pull real changelog pages (HTML noise) unless `--watch-only` is used for targeted runs.
- **Agent runtime reliability:** OpenCode/Gemini free tier hit rate/quota limits (5/min, 20/day observed) and one run hung after producing a valid decision; process was terminated.
- **Cost telemetry is partial.** DriftLock records duration/model/exit/log paths; token/USD cost depends on agent CLI reporting (`opencode stats`) and was not fully captured.
- **Fix proof is scoped:** red/green/conformance + test-title integrity. It does not prove live API behavior, type-check correctness, or that the red gate fails for the intended specific tests only. When no deterministic schema impact is available, conformance is reported as not statically comparable and the red/green gates remain the proof boundary. `proven` is never granted from agent self-attestation; unsafe attestation modes (if enabled) are recorded as `attested` only.
- **PR creation** is local by default; the web/backend GitHub App path created draft PR #5 on the owner-approved `driftlock-acceptance-fixture` branch (verified 2026-12-28, read back from GitHub). Arbitrary customer-repo live PR creation is still unverified.
- **Provider discovery auto-tracks only providers with built-in selection rules** (currently Stripe, GitHub, and Slack; Slack falls back to its changelog). Other detected providers are listed in inventory/discovery as unresolved unless a source is declared in `.driftlockrc.json`.
- **Unrecognized third-party APIs are surfaced, not auto-monitored.** Unknown external hosts and API-ish SDK packages appear as `(unrecognized)` providers in the inventory and as unresolved in discovery; they need a declared source before drift can be tracked.
- **Live GitHub App connect/clone/draft-PR creation** is verified on the owner-approved `NalinDalal/driftlock-acceptance-fixture` (2026-12-28); interactive browser OAuth against real GitHub was previously exercised but is covered in the suite with mocked GitHub endpoints, not automatically live-tested per run.
- **Ephemeral runner path is proven by local simulation, not a live workflow run.** `test/runner.test.ts` drives server → signed dispatch → runner execution with the scripted agent → signed callback → `proven` remediation. Dispatching via GitHub `repository_dispatch` (`DRIFTLOCK_RUNNER_GITHUB_REPO`) and running `examples/runner/driftlock-runner.yml` on GitHub-hosted/Blacksmith runners has not been exercised against real GitHub credentials or a real runner.
- **Runner isolation is the CI runner's.** GitHub-hosted/Blacksmith runners are disposable and isolated from the control-plane server, but they are still shared CI infrastructure with the repository's own workflow permissions; treat the workflow job as untrusted execution.

## Safety caveats

- A deterministic gate cannot rescue a wrong but structurally valid `not_affected` decision (false negative). This is the main product risk.
- Human review is mandatory before merge/deploy.
- Do not treat `REMEDIATION PROVEN` as production safety; it means the defined gates passed.
