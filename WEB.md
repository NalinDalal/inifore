# Inifore web app and backend

> **Status: frozen.** The process architecture, API contract, and enforcement rules are defined in [docs/architecture.md](docs/architecture.md). The backend daemon owns all state and execution; this document covers operating it and the browser workflow. Do not reintroduce SSR routes or backend imports into clients.

A browser workspace over the same engine: sign in, connect a repository, watch provider changes, read the investigation, review the proof gates, and open a draft pull request. No terminal, and no second copy of the detection logic — the backend layer calls `scan`, `captureContracts`, `ingest`, `matchImpacts`, `buildInvestigationPacket`, `runFix`, and the PR packaging code exactly as the CLIs do.

```
src/backend/       independent API daemon (owns DB, worker, scheduler, SSE)
  main.ts          entry point: config, database, recovery, worker, scheduler, HTTP
  api.ts           versioned /api/v1/* JSON routes, auth, SSE, writes
  routes/          github (install + webhook), aiSettings, api (runner/jobs/health), context
  schema.ts        PostgreSQL table definitions (Drizzle schema source of truth)
  pg.ts            pool, Database wrapper, migrations, readiness, transactions
  db.ts            row mapping and authorization-scoped data access
  auth.ts          hashed sessions, CSRF, local and GitHub users
  apiAuth.ts       bearer dl_live_ API keys + cookie/CSRF auth for API routes
  crypto.ts        AES-256-GCM token encryption, HMAC, constant-time compare
  http.ts          router, cookies, origin guard, headers
  github.ts        App JWT, webhook verification, OAuth, installs, draft PRs
  jobs.ts          durable queue: dedupe, retry policy, heartbeats, recovery
  workspaces.ts    local/GitHub workspaces, path guard, git, patch capture
  worker.ts        job handlers for sync, investigate, remediate, dispatch_runner, PR, refresh
  pipeline/        sync, investigate, remediate, runnerDispatch, runnerCallback, pullRequest
  queries.ts       read models for the JSON API
  models.ts        response DTO types (never expose secrets/internal config)
  ai/              BYOK + managed AI credentials, adapters
frontend/src/     React + TypeScript + Vite API client (all screens, no SSR)
frontend/server.ts static server for frontend/dist + /api proxy (:5173)
src/cli-api.ts       API-only CLI client
```

The runner contract lives in `src/runner.ts` and `src/runner/`: protocol types and HMAC token derivation (`protocol.ts`), job execution (`runJob.ts`), and server-side dispatch/callback HTTP (`dispatch.ts`).

## Run it locally

Requires Node 24+ (developed on Node 26), git, and PostgreSQL 16 (the repo includes Docker Compose). The backend uses Drizzle ORM + `pg` and applies its migrations on startup; if PostgreSQL is unreachable the backend fails fast. The web client under `frontend/` has its own dependencies: install them once with `npm install --prefix frontend`, then `npm run frontend:build` (or `npm run app`, which builds for you).

**Start PostgreSQL:**
```bash
docker compose up -d        # postgres:16 on 127.0.0.1:5432 (inifore/inifore/inifore)
```
Set `DATABASE_URL` in `.env` if you use another server; the default matches the Compose service. `DATABASE_POOL_MAX` optionally caps the pool (default 10).

**Personal / local mode (one command):**
```bash
npm run app
```
Starts backend + frontend, opens the browser, and enables local sign-in, local folders, 15-minute auto-sync,
and autopilot by default. Any environment variable or `.env` value already set wins.

**Manual / separate processes:**
```bash
npm run dev                     # backend :3000 + frontend dev server :5173
# or individually:
npm run dev:backend             # http://127.0.0.1:3000
npm run dev:frontend            # http://127.0.0.1:5173 (proxies /api to backend)
```
The frontend dev server proxies `/api` (including `/api/v1/events` SSE) to the backend on port `3000`;
use `?api=http://host:port` to override the backend URL. For local sign-in/local folders set
`INIFORE_ALLOW_LOCAL_AUTH=1` and `INIFORE_ALLOW_LOCAL_REPOS=1` (or use `npm run app`).

Open <http://127.0.0.1:5173>. With `INIFORE_ALLOW_LOCAL_AUTH=1` the client offers **Continue on this computer** via the backend API, and the Repositories page offers **Use a project on this computer** when `INIFORE_ALLOW_LOCAL_REPOS=1`. Both switches are development settings forced off in production; in production sign-in is GitHub OAuth and repositories come from the App installation.

### Local sandbox against a Stripe-shaped spec

The acceptance test in `test/api-e2e.test.ts` does this automatically. By hand:

1. Copy `examples/stripe-demo/repo` somewhere, `git init`, commit.
2. Serve `examples/stripe-demo/specs/old.json` at `http://127.0.0.1:8899/spec.json`.
3. Connect the checkout at `/repos`, add a `Stripe` / `spec` source pointing at that URL, and sync. That stores the baseline; the change list stays empty.
4. Replace the served file with `new.json` and sync again.
5. The change appears as breaking, with the exact matched file and line.
6. Investigate (needs an agent command), then remediate. The red / green / conformance gates decide whether it is proven.
7. A local checkout cannot open a pull request. That refusal is deliberate; connect the repository through GitHub instead.

The UI labels every claim: **deterministic** (computed from the diff and the repository), **inferred** (agent classification, checked against real file lines), **unverified** (a gate did not pass).

## GitHub App setup

Create one App per deployment, under the account or organization that will own the installation. GitHub only delivers webhooks to a public URL, so for real installs you need a deployed HTTPS origin (or a tunnel such as `cloudflared` / `ngrok` for evaluation). Local-only evaluation does not need this: use the local repository mode above.

1. **Create the App**: GitHub → Settings → Developer settings → GitHub Apps → New GitHub App.
   - Homepage URL: your deployment URL.
   - Callback URL: `https://<host>/api/v1/auth/github/callback`
   - Setup URL (optional): `https://<host>/github/install/callback`, with **Redirect on update** checked.
   - Webhook URL: `https://<host>/webhooks/github`
   - Webhook secret: a long random value.
2. **Permissions** (minimum):
   - Repository → Contents: **Read and write** (clone, branch, commit).
   - Repository → Pull requests: **Read and write** (draft PR, state).
   - Repository → Metadata: **Read** (always on).
   - Nothing else. No administration, no workflows, no merge.
3. **Subscribe to events**: `Installation`, `Installation repositories`, `Push`, `Pull request`. Inifore verifies every delivery's HMAC and ignores duplicates by delivery id.
4. **Create a private key** and download the `.pem`. Generate a client secret.
5. **Set the environment**:

```bash
GITHUB_APP_ID=123456
GITHUB_APP_SLUG=your-app-slug
GITHUB_APP_PRIVATE_KEY="$(cat your-app.private-key.pem)"
GITHUB_CLIENT_ID=Iv1...
GITHUB_CLIENT_SECRET=...
GITHUB_WEBHOOK_SECRET=...
DRIFTLOCK_PUBLIC_URL=https://inifore.example.com
DRIFTLOCK_SECRET=<32+ random bytes, hex or base64>
NODE_ENV=production
DRIFTLOCK_AGENT_CMD="opencode run"
```

`DRIFTLOCK_SECRET` is required in production and encrypts stored OAuth tokens. Sessions are stored only as SHA-256 hashes; the cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` when the public URL is HTTPS.

6. **Install** the App on the target account from `/repos`, then connect repositories. Installation tokens are minted on demand and cached in memory only; they are never written to disk or sent to the browser.

### What the pull request action does

`POST /api/v1/changes/:id/create-pr` refuses unless all of the following hold: the remediation is `proven`, the repository is GitHub-connected with a live installation, and the App is configured. It then creates a **draft** pull request from a branch named `inifore/<provider>-<short-id>`, with the gates and caveats in the body. It never merges, force-pushes, or deploys. Webhook events update the stored PR state.

## Ephemeral runner mode

Set `DRIFTLOCK_RUNNER_URL` (direct HTTP runner endpoint) or `DRIFTLOCK_RUNNER_GITHUB_REPO=owner/repo` (GitHub `repository_dispatch`) to move remediation execution off the server. `POST /changes/:id/remediate` then queues a `dispatch_runner` job instead of a server-side `remediate` job. The server pins the current HEAD, packages the pre-change baseline and call-site contracts into a signed `RunnerJob`, marks the remediation `verifying`, and sends the job.

- **Outbound**: `POST <DRIFTLOCK_RUNNER_URL>` with the full job, or GitHub `repository_dispatch` (`event_type: inifore-run`) with a small envelope (`jobId`, `jobToken`, `jobUrl`, `callbackUrl`).
- **Job fetch**: `GET /api/runner/jobs/:id` requires `Authorization: Bearer <jobToken>` and returns the stored job before it expires (2 hour TTL).
- **Runner**: `node src/runner.ts run-job --job-url ... --job-token ... --workdir .` checks out the pinned commit, writes the baseline/contracts into `.inifore`, runs `runFix`, parcels a branch + patch, optionally opens a draft PR when `DRIFTLOCK_PR_TOKEN` is present, then posts the result to `callbackUrl` signed with the per-job token.
- **Inbound**: `POST /api/runner/callback` verifies the signature with a token derived as `HMAC(DRIFTLOCK_SECRET, "runner-job:" + jobId)`. A valid result that claims success without `report.proven` is downgraded to `not_proven`. Unknown jobs are 404, forged signatures 401, expired jobs 409.
- **Template**: copy `examples/runner/inifore-runner.yml` into the runner repo; switch `runs-on` for Blacksmith.

In runner mode `DRIFTLOCK_AGENT_CMD` is still configured on the server: it is the agent command string placed in the job for the runner to execute, not a command the server runs.

## Operations

- **Durable jobs**: every action is a row in `jobs`. Progress, attempt count, error, and result survive refresh and restart. Sync and PR-state refresh retry up to three times; investigation, remediation, and PR creation are one-shot because repeating them can duplicate side effects. Startup recovery requeues safe work and marks interrupted one-shot work failed for manual review.
- **Timeouts**: `DRIFTLOCK_JOB_TIMEOUT_MS` bounds each job; `DRIFTLOCK_AGENT_TIMEOUT_MS` bounds the external agent. A timeout fails the job, never reports success.
- **Artifacts**: `packet.json`, `decision.json`, `agent.log`, `run.json` are served through an allowlist scoped to the owning account. Anything else is a 404.
- **Data**: durable state in PostgreSQL (`DATABASE_URL`), with Drizzle migrations in `drizzle/` applied on startup under an advisory lock. Workspaces live under `$INIFORE_DATA_DIR/workspaces` and run artifacts under `$INIFORE_DATA_DIR/runs`. Back up both PostgreSQL and the data directory to preserve history.
- **Health**: `GET /api/v1/healthz` pings PostgreSQL and reports `{ ok, database, githubApp, agent }` (200 when ready, 503 when the database is unavailable) without exposing secrets; `/healthz` is the legacy alias.

## Verification status

Covered by automated tests (`npm test`):

- the full acceptance path over HTTP with a real git checkout and a locally served spec: connect → baseline → real spec swap → breaking change with a matched `file:line` → investigate → three passing gates → refusal to open a local PR;
- the runner simulation: server dispatch (`dispatch_runner`) → local HTTP runner endpoint → engine execution with the scripted agent → signed callback → `proven` remediation; plus token/payload validation, job fetch auth, forged-signature refusal, and downgrade of an unproven success claim;
- session gating, CSRF, cross-origin rejection, account isolation, artifact allowlist, security headers, webhook rejection without a signature;
- token encryption and tamper rejection, App JWT structure, webhook HMAC, path traversal;
- job dedupe, retry only for safe operations, heartbeat recovery.

Not yet verified against live GitHub (no App credentials in this environment): OAuth round-trip, installation callback against a real account, cloning with a minted installation token, and creating a real draft PR. The code paths exist and are exercised with mocked fetch where possible, but treat the first real install as an integration test, not a proven production path.

## Limits

- PostgreSQL is the only backend store; there is no SQLite/PostgreSQL dual runtime or automatic fallback.
- Job claiming is atomic in PostgreSQL, but running multiple backend instances and horizontal scaling are not yet a validated deployment story.
- The agent is an external command. Inifore never calls an LLM itself, so a deployment without `DRIFTLOCK_AGENT_CMD` can detect changes but cannot investigate or fix them.
- Without runner mode, repository code is read by the server-side engine and by the agent command. With `DRIFTLOCK_RUNNER_URL` or `DRIFTLOCK_RUNNER_GITHUB_REPO` set, remediation executes on the ephemeral runner instead; the server still clones GitHub workspaces for sync/discovery and contract capture. Connect only repositories you are willing to have synced on the server.
