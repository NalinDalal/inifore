# Inifore Discovery Validation

Reproducible audit of Inifore API discovery on 5 real public repositories (not used to build fixtures).

## Commands

```bash
# baseline
npm test
npm run test:discovery

# scan real repos (example)
mkdir -p /tmp/inifore-audit/repos /tmp/inifore-audit/out
git clone --depth 1 https://github.com/openai/openai-quickstart-node.git /tmp/inifore-audit/repos/openai-quickstart-node
node src/cli.ts scan /tmp/inifore-audit/repos/openai-quickstart-node --out /tmp/inifore-audit/out/openai-quickstart-node
node src/cli.ts endpoints /tmp/inifore-audit/repos/openai-quickstart-node --json --out /tmp/inifore-audit/out/openai-quickstart-node
```

## Artifacts

- `repositories.json` - repo URLs/SHAs/categories.
- `inventory/` - raw `inventory.json` outputs from `node src/cli.ts scan ... --out ...` (before audit fix).
- `inventory-after/` - rescanned inventories after evidence-backed fixes.
- `ground-truth/` - manually reviewed, scoped ground truth manifests (separate from detector output).
- `metrics.json` - baseline/after metrics (computed from scoped ground truth only).
- `failures.md` - false positives/negatives/root causes.
- `before-after.md` - before/after comparison.
- `drift-case-study.md` - historical/local drift case study.
- `summary.md` - overall validation summary.
- `stripe-webhook-proof/` - complete Stripe `account.updated` webhook product proof run: `README.md` (5 hypotheses), `proof.json`, `change-detail.json`, `investigation.json`, `remediation.patch`, `run/backend-frontend.txt`. Reproduce with `node scripts/verify-stripe-webhook.mjs`.
- `github-webhook-proof/` - live GitHub-connected proof run on `NalinDalal/driftlock-acceptance-fixture` (branch `stripe-webhook-proof`): `README.md`, `proof.json`, `change-detail.json`, `investigation.json`, `remediation.patch`, `pull-request.json` (draft PR #5), `reproduce.md`.

## Notes

- No secrets are included; scanner redacts secret values in snippets.
- Ground truth is scoped where full manual audit was impractical (see each manifest).
- Dub aggregate precision/recall is intentionally not computed (incomplete ground truth).
