# Drift Case Study (Historical/Controlled)

## Status

**Historical/controlled test.** Not live provider monitoring.

## Real repository input

- Repo: `openai-quickstart-python`
- URL: https://github.com/openai/openai-quickstart-python
- Commit: `2180c788f6ac6abed41167d95b1daefa5dcee501`
- Inifore scan result: detected OpenAI SDK integration (`pyproject.toml` dependency + `src/quickstart/api.py` OpenAI import/client usage), confidence definite/probable signals as recorded in `inventory/openai-quickstart-python.json`.

## Demonstrated drift-to-repair workflow (proven scripted demo)

I used the existing deterministic demo because it exercises the full proof-gated repair path end-to-end:

Command:
```bash
node --experimental-strip-types scripts/demo-e2e.mjs
```

Observed result:
- Drift observed from local spec baseline vs updated spec.
- Fix packet generated.
- Scripted agent applied fix.
- Proof gates passed: `PASS red ...`, `PASS green ...`, `PASS conformance ...`
- `REMEDIATION PROVEN` (deterministic), PR artifact packaged (no PR created).

This demonstrates: scan/observe -> evidence packet -> fix -> red/green/conformance proof.

## What was not validated

- No live OpenAI API change was monitored.
- No live GitHub PR was created.
- No external LLM agent was used for the repair.
- The OpenAI quickstart real repo was not modified; the repair proof was on the synthetic Stripe demo fixture used by the existing demo.

## Conclusion

The proof-gated repair pipeline is demonstrably functional in a controlled historical/synthetic drift scenario. Real-repo inventory discovery works for the audited OpenAI quickstart repo. A live provider-change-to-real-repo-PR validation remains unproven.
