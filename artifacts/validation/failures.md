# Discovery Failures (Real-Repo Audit)

## Confirmed false positives / noise (evidence-backed)

### 1. Schema/doc/tooling URLs classified as external API integrations (High impact)
- **Repos:** openai-quickstart-node, accept-a-payment (full repo), dub
- **Evidence:**
  - `openai-quickstart-node/biome.json:2` `$schema` -> `https://biomejs.dev/schemas/2.6.11/schema.json` reported as `direct-http` probable integration (before fix).
  - accept-a-payment full scan reported `schemas.android.com`, `www.w3.org`, `www.gradle.org`, `developer.android.com`, `vitejs.dev` as unrecognized integrations (before fix).
  - dub full scan reported `tailwindcss.com`, `turbo.build` etc. as unrecognized integrations.
- **Root cause:** config URL extraction accepted any external URL in config files without excluding schema/doc/tooling hosts or `$schema` metadata lines.
- **Fix applied:** excluded common schema/doc/tooling hosts and `$schema`/schema-path config URLs when no known provider/client evidence.
- **Status:** fixed for evidenced cases; not a complete taxonomy.

### 2. Local/dev host treated as external integration (Medium impact)
- **Repo:** dub
- **Evidence:** `api.localhost` reported as unrecognized integration.
- **Root cause:** `.localhost` hosts not reserved (only localhost/127.0.0.1 had special handling).
- **Fix applied:** treat `*.localhost` as reserved.
- **Status:** fixed.

### 3. Inbound app routes mixed into integration inventory (Medium impact, classification)
- **Repo:** openai-quickstart-python
- **Evidence:** FastAPI/Flask routes (`GET /`, `POST /chat`, etc.) reported as `route` integrations.
- **Root cause:** route detector intentionally maps exposed endpoints; inventory/endpoint map includes them (direction inbound) but product question "third-party API dependency" needs separation.
- **Fix applied:** none (direction is already marked inbound). Needs reporting/filtering refinement.
- **Status:** open; low-risk but confusing for "third-party only" reports.

## False negatives (scoped ground truth)

- None observed in the scoped/manual ground-truth sets for openai-quickstart-node/python, bolt-python-starter-template, accept-a-payment-go scoped sample, dub scoped sample.

## Unresolved/ambiguous items (preserved, not counted as TP)

- Dynamic/non-literal client calls appear as unresolved (`target: null`) in multiple repos. Correct to preserve; unresolved rate remains non-zero.

## Not audited / unknown

- Full Dub ground truth (large monorepo) — unknown.
- Full accept-a-payment multi-language sample ground truth — unknown beyond scoped Go server.
- Real-repo false-positive rate across all 1767 Dub integrations — unknown (would require manual labeling).
