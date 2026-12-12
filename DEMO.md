# DriftLock Demo (E2E)

This demo shows the full DriftLock path on a synthetic Stripe-like API change:

**provider contract change -> drift detection -> impact localization -> evidence-backed brief -> agent remediation -> red/green/conformance proof -> reviewable PR artifact**

## What this demo uses

- Repo: `examples/stripe-demo/repo` (small Stripe invoice consumer)
- Old spec: `examples/stripe-demo/specs/old.json` (`amount_paid` is integer cents)
- New spec: `examples/stripe-demo/specs/new.json` (`amount_paid` becomes object `{amount,currency}`)
- Agent: scripted by default for reproducibility (no LLM). You can pass a real OpenCode agent.

No external services, no paid dependencies. The "provider spec" is served locally and swapped to simulate a published API change.

## Run (deterministic, zero-upfront-cost)

```bash
node --experimental-strip-types scripts/demo-e2e.mjs
```

Artifacts are copied to `examples/stripe-demo/artifacts/`.

## Run with a real OpenCode agent

```bash
node --experimental-strip-types scripts/demo-e2e.mjs --agent "opencode run -m google/gemini-3-flash-preview --auto"
```

This uses a real agent for remediation. Cost/quota depends on your configured OpenCode provider/model.

## What to look at

- `examples/stripe-demo/artifacts/drift.json` - detected contract change + impacted read.
- `examples/stripe-demo/artifacts/brief.md` - evidence-backed fix brief (file/line/field/old->new shape).
- `examples/stripe-demo/artifacts/packet.md` - acceptance criteria (red/green/conformance) given to the agent before editing.
- `examples/stripe-demo/artifacts/remediation.json` - proof result (red failed on base, green passed after fix, conformance passed).
- `examples/stripe-demo/artifacts/pr.md` - reviewable PR body (not opened, not merged).

## Expected result

- Drift: `GET /v1/invoices 200.data[].amount_paid` changed `integer -> object`.
- Impact: `src/invoice.mjs` reads `.data[0].amount_paid`.
- Fix: handles both shapes (`amount_paid.amount` when object).
- Proof: `REMEDIATION PROVEN` with red/green/conformance pass.
- Delivery: local branch + `pr.md` generated; no merge, no deploy.

## Safety

- The agent never grades its own work; DriftLock runs proof gates.
- `pr` refuses to package unless remediation is proven.
- No silent merge/deploy. Human review is required.

## Notes

This is a controlled synthetic demo. It proves the wiring and verification path. It does not claim production accuracy for agent localization across arbitrary repos (see `LIMITATIONS.md`).
