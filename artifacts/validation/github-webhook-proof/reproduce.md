# Reproducing the GitHub-connected proof

This run used the owner-approved repository `NalinDalal/driftlock-acceptance-fixture` and an existing authorized GitHub OAuth token (never printed or stored in the repo). The Stripe webhook fixture lives on branch `stripe-webhook-proof` (added without changing `main`).

For a fresh run:
1. Create/approve a branch or repo containing `src/webhook.mjs` and `test/webhook.test.mjs` from `examples/stripe-webhook-demo/repo`.
2. Configure the backend with live GitHub App credentials (`GITHUB_APP_*`, `GITHUB_CLIENT_*`), a fresh `INIFORE_SECRET`, and `INIFORE_AGENT_CMD="opencode run"`.
3. Sign in as a GitHub user with access to the installation (OAuth session), then via the backend API:
   - `GET /api/v1/repos/available`
   - `POST /api/v1/repos {owner, name, defaultBranch}`
   - `POST /api/v1/repos/:id/settings {test_cmd: "node --test test/webhook.test.mjs", ...}`
   - `POST /api/v1/repos/:id/sources {provider: "Stripe", kind: "spec", url: <local before.json server>}`
   - `POST /api/v1/repos/:id/sync` → wait → swap to `after.json` → `POST /api/v1/repos/:id/sync`
   - `POST /api/v1/changes/:id/investigate` → wait
   - `POST /api/v1/changes/:id/remediate` → wait
   - `POST /api/v1/changes/:id/create-pr` → wait
4. Read back the draft PR with GitHub API.
