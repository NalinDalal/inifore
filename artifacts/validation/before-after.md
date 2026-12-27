# Before / After (Evidence-Backed Fixes)

## Baseline

- Tests: `npm test` -> 161 pass / 0 fail.
- Fixture harness: `npm run test:discovery` -> 10/10 expected found (synthetic fixtures).
- Real-repo scans saved in `inventory/`.

## Fixes applied

1. **Schema/doc/tooling URL filtering** (`src/detectors/http.ts`)
   - Added common non-API/schema hosts (biomejs.dev, schemas.android.com, www.w3.org, gradle.org, vitejs.dev, tailwindcss.com, turbo.build, developer.android.com, etc.).
   - Ignored `$schema` / schema-path config URLs when there is no known provider/client evidence.
2. **Local dev host filtering** (`src/detectors/http.ts`)
   - Treated `*.localhost` as reserved.

## After

- Tests: `npm test` -> 161 pass / 0 fail.

| Repo | Metric | Before | After |
|---|---|---:|---:|
| openai-quickstart-node | findings | 25 | 24 |
| openai-quickstart-node | integrations | 7 | 6 |
| openai-quickstart-node | scoped TP / FP / FN | 2 / 1 / 0 | 2 / 0 / 0 |
| accept-a-payment (full repo scan) | findings | 708 | 589 |
| accept-a-payment (full repo scan) | integrations | 115 | 85 |
| accept-a-payment (full repo scan) | doc/schema noise examples | present (schemas.android.com, www.w3.org, www.gradle.org, vitejs.dev, developer.android.com) | removed |

Repos not rescanned after fix: openai-quickstart-python, bolt-python-starter-template, dub (large). Their baseline inventories remain in `inventory/`.

## Net assessment

- Precision improved on evidenced false-positive classes.
- No scoped ground-truth regressions observed.
- Recall on scoped ground truth remained 100% for audited cases (small sample).
