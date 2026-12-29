# DriftLock browser demo runbook (local / real GitHub)

## 0) Prereqs
- Node 24+ (`node -v`)
- A git repo to test (or use `examples/stripe-webhook-demo/repo` as a local repo)
- For real-model remediation: Cloudflare Workers AI token + account id (or any OpenAI-compatible key)
- For real GitHub draft PR: GitHub App configured + owner-approved test repository

## 1) Configure env (no secrets in git)
```sh
cp .env.example .env
# edit .env, then export the vars in your shell (Node does not auto-load .env):
set -a; source .env; set +a
```

Minimum for local browser demo (no GitHub, local repo):
- `DRIFTLOCK_ALLOW_LOCAL_AUTH=1`
- `DRIFTLOCK_ALLOW_LOCAL_REPOS=1`
- `DRIFTLOCK_SECRET=<random 32+ bytes>`

Real-model remediation (no fake fallback):
- `OPENAI_API_KEY=<token>` (Cloudflare API token / provider key)
- `OPENAI_BASE_URL=https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1`
- `OPENAI_MODEL=@cf/zai-org/glm-4.7-flash` (or chosen model)

GitHub App (real install + draft PR):
- `DRIFTLOCK_PUBLIC_URL=https://<your-public-origin>` (must match GitHub App callbacks)
- `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` (PEM; `\n` escapes ok)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`

## 2) Start
```sh
npm run dev         # backend http://127.0.0.1:3000 + frontend http://127.0.0.1:5173
# or the one-command local mode with autopilot + local auth/folders:
npm run app
```
Open: `http://127.0.0.1:5173` (frontend proxies `/api` to backend at `http://127.0.0.1:3000`).

## 3) Demo sequence (local, no GitHub)
1. Open `http://127.0.0.1:5173` → “Continue on this computer”.
2. Repositories → “Use a project on this computer” → full path to a git repo.
3. On repo page, add a watch source (provider=`Stripe`, kind=`spec`, URL to after-spec; for local demo serve spec over http).
4. Click **Sync** (scan). First sync stores baseline; change the watched spec/baseline to represent the after-change then sync again to see drift.
5. Open the change → review drift + affected source location.
6. Click **Investigate** (if required) then **Remediate**.
7. Review patch, regression tests, and proof (red/green/conformance). If proof fails, no PR.
8. PR creation requires a GitHub-connected repo (local repos show a clear error).

## 4) Demo sequence (real GitHub, owner-approved test repo)
1. Open app → “Sign in with GitHub” (GitHub App OAuth).
2. Install GitHub App on the **approved test repo only**.
3. Select the repo in Inifore.
4. Add Stripe watch source (spec URL) and run **Sync/Scan**.
5. Open detected drift → confirm affected source file.
6. Click **Remediate** (real model runs; no fake fallback). Wait for proof.
7. If proven, click **Create draft PR** → open PR URL.
8. Negative case: run bad-fix scenario (Phase 5 Scenario B) / force a failing remediation and confirm no PR is created.

## 5) Safety
- Never print/commit secrets. `.env` and `*.pem`/`*.key` are gitignored.
- No PR is created unless remediation proof is `proven`.
- Never modifies default branch directly; draft PR only.
- Do not install app on unapproved repos.
