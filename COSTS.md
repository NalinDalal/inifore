# Costs (actual + observed)

Immediate budget: $0. No paid services purchased/enabled for this MVP.

## Actual observed (this environment)

| Item | Actual cost | Notes |
|---|---:|---|
| Deterministic scan/observe/brief/prove/fix/pr (scripted agent) | $0 | Local Node.js only, no LLM calls. Demo: `node --experimental-strip-types scripts/demo-e2e.mjs`. |
| Stripe registry poll (4 sources) | $0 | Public HTTP fetches, local state only. |
| OpenCode + Google Gemini 3 Flash Preview (`google/gemini-3-flash-preview`) | $0 upfront (API key already configured) | Used for real-agent localization benchmark. **Quota limits observed:** 5 requests/min and 20 requests/day on free tier; caused retries and one hung session (killed) after decision was written. Not sustainable for repeated runs. |
| OpenCode free model (`opencode/iceman-free`) | $0 but unusable | Hit free usage limit. |
| Groq `openai/gpt-oss-120b` via OpenCode | $0 but unusable for this context | TPM limit (8000/min) exceeded by OpenCode agent prompt/context. |

## Token/cost telemetry

- DriftLock currently records: model/agent command (when provided), run timestamps, duration (`run.json` / investigation run meta), agent exit/timeout/log path.
- DriftLock does **not** invent token counts or USD pricing.
- For OpenCode runs, capture actual usage separately:
  ```bash
  opencode stats
  opencode stats --models
  opencode stats --cost
  ```
  Record those outputs alongside benchmark artifacts when available.

## Cost per run (measured/known)

| Run | Measured |
|---|---|
| E2E demo (scripted agent) | local only; 0 model/API calls; completes in seconds on local machine (see demo output). |
| Localization investigation (Gemini 3 Flash, 3-case blind set) | packet->decision observed ~25s / ~47s / ~67s; token/cost not captured from OpenCode CLI; free-tier quota hit (20/day). |

## Estimated future infrastructure (not incurred)

- Hosted scheduler for polling: small cron/worker ($0 on existing machine; low-cost VM if hosted later).
- LLM agent calls (real localization/remediation): depends on model/provider pricing and repo/context size; measure with `opencode stats --cost` before claiming unit economics.
- Storage: negligible for JSON/markdown evidence snapshots.

## Operating rule

Prefer local execution, existing infrastructure, and free allowances. Do not purchase services or enable paid infrastructure without explicit approval. If a run requires paid quota, mark as blocked/unmeasured rather than guessing cost.
