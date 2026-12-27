# Validation Summary

## What was tested

5 real public repos scanned (recorded in `repositories.json`), with manual/scoped ground truth for 4 audited targets and a limited sanity sample for Dub.

## Baseline (scoped)

- Fixture harness: 10/10 expected, recall 100%, precision proxy 100%, confidence accuracy 100%, duplicates 0% (small synthetic fixtures only).
- Real-repo scoped/manual audits:
  - openai-quickstart-node: TP 2, FP 1, FN 0 (biomejs.dev schema URL false positive)
  - openai-quickstart-python: TP 1, FP 0 (third-party), FN 0; 6 inbound route items mixed into inventory (classification noise)
  - bolt-python-starter-template: TP 2, FP 1, FN 0 (Slack manifest docs URL)
  - accept-a-payment-go (scoped): TP 3, FP 0, FN 0; full-repo scan had doc/schema URL noise
  - dub (scoped sample): TP sample 2/2, aggregate unknown

## Fixes (evidence-backed)

- Filtered schema/doc/tooling config URLs and `$schema` metadata.
- Reserved `*.localhost`.

## After

- openai-quickstart-node: TP 2, FP 0, FN 0 (integrations 7 -> 6).
- accept-a-payment full scan: integrations 115 -> 85, findings 708 -> 589; evidenced schema/doc noise removed.
- Full test suite: 161 pass / 0 fail.

## Ready for first design partner?

**Conditionally, for a narrow pilot** (Node/TS + Python + Go repos where third-party SDK/HTTP/config integrations are the target), with human review.

Evidence supporting limited readiness:
- Scanner produces evidence-backed inventory with confidence/direction/redaction.
- Scoped real-repo audits found expected third-party integrations (TPs) with no scoped false negatives.
- Evidence-backed fixes removed observed schema/doc/localhost noise.
- Existing proof-gated drift repair demo passes (`REMEDIATION PROVEN`).

Evidence against broad readiness:
- Only 4 scoped manual audits + 1 sampled large repo; Dub aggregate unknown.
- Inbound routes/config-doc URLs can still create classification noise.
- No live provider monitoring / live real-repo PR repair validation.
- Precision/recall not established at scale; unresolved/dynamic cases remain.
