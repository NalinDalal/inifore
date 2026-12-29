# Inifore architecture

**Status: frozen.** This architecture is the accepted foundation. It was
migrated from the legacy SSR app, verified end to end, and is not to be
restructured further without a concrete engineering requirement or
reproducible defect.

Inifore is a persistent backend daemon with replaceable clients. The backend
owns all execution and state. The web UI, CLI and future desktop clients are
pure API clients: closing, crashing or restarting one never stops the backend,
and the backend keeps working without any connected client.

## Working on the frozen architecture

- Focus on product functionality and reliability, not architecture churn.
- Fix architectural issues only when an actual requirement or reproducible
  defect justifies it.
- Preserve existing API contracts and backward compatibility where possible.
- Add tests for every new capability, including boundary checks where relevant.
- Keep backend/client boundaries enforced: clients use HTTP + SSE only and
  never import backend implementation, access the database, or hold server
  credentials.
- Do not rewrite working systems for stylistic reasons.
- Do not reintroduce SSR rendering, server-side HTML routes, legacy form
  handlers, or a second backend process.

## Processes

```
                  INIFORE BACKEND
                Independent daemon
             (npm run dev:backend, :3000)
                       |
          +------------+------------+
          |            |            |
       Database      Workers     Scheduler
      (SQLite)      (job queue)  (monitoring)
          |            |            |
          +------------+------------+
                       |
                 Versioned API
              /api/v1/* + SSE/events
                       |
          +------------+------------+
          |            |            |
       Web UI         CLI       Desktop app
     (:5173 dev      (npm run     (future API
      server + proxy) cli)         client)
          |            |            |
          +------------+------------+
                 Same backend
```

- **Backend** (`src/backend/main.ts`): API-only process on `PORT` (default
  `3000`). Owns the SQLite database, GitHub App/OAuth, AI credentials
  (BYOK + managed), detection, investigation/remediation/proof engine, job
  worker, scheduler, crash recovery and SSE events. It serves JSON only — no
  HTML pages.
- **Web UI** (`frontend/index.html` served by `src/frontend/main.ts`):
  standalone static client on `INIFORE_FRONTEND_PORT` (default `5173`). No
  build step, no server-side rendering, no backend imports. The dev server
  proxies `/api` (including `/api/v1/events` SSE) to the backend; a `?api=`
  query parameter points it directly at another backend. Talks exclusively to
  `/api/v1/*` and `/api/ai/*`.
- **CLI** (`src/cli-api.ts`): HTTP-only client for the same API, using a
  `dl_live_` API key or interactive session (default `INIFORE_API_URL`
  `http://127.0.0.1:3000`).

There is no legacy SSR application. The old server-rendered layer
(`src/web/server.ts`, `src/web/app.ts`, HTML views, form handlers, SSR
assets, `web` script) has been removed; the repository has one architecture.

## Commands

```bash
npm run app          # personal local mode: backend :3000 + frontend :5173, local sign-in/folders, 15m auto-sync, autopilot
npm run dev          # dev: backend :3000 + frontend :5173 as independent processes
npm run dev:backend  # API daemon only on PORT (default 3000) + worker/scheduler
npm run dev:frontend # frontend dev server only on INIFORE_FRONTEND_PORT (default 5173), proxy /api -> :3000
npm run backend      # alias for dev:backend
npm run frontend     # alias for dev:frontend
npm run cli -- dashboard
npm run cli -- changes --filter breaking
npm run cli -- change <drift-id>
npm test             # unit + API + e2e + boundary + process-independence tests
```

Startup order does not matter: start the backend first (or not at all — the
frontend shows a "backend unreachable" state and retries).

## API contract (v1)

All endpoints require a session cookie (GitHub OAuth) or a `dl_live_` API
key (read scope for GET, write scope for POST/DELETE). Cookie writes also
require CSRF (`X-CSRF-Token` header). Responses never contain secrets,
workspace paths, internal commands, or server configuration; repo settings
expose only safe sanitized values plus boolean presence flags.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/healthz` | public readiness |
| GET | `/api/v1/dashboard` | counts, repos, attention, proven fixes, jobs |
| GET | `/api/v1/repos`, `/api/v1/repos/:id` | repositories + sources + recent changes |
| GET | `/api/v1/repos/available` | GitHub installations + connectable repos |
| POST | `/api/v1/repos` | connect a GitHub repository |
| POST | `/api/v1/repos/local` | connect local checkout (dev only, 404 unless enabled) |
| DELETE | `/api/v1/repos/:id` | disconnect |
| POST | `/api/v1/repos/:id/sync` | queue sync job (202) |
| POST | `/api/v1/repos/:id/monitoring` | pause/resume monitoring |
| POST/DELETE | `/api/v1/repos/:id/sources[/:sourceId]` | provider sources |
| POST | `/api/v1/repos/:id/settings` | per-repo settings (sanitized; encrypted key supported) |
| GET | `/api/v1/repos/:id/endpoints?q=` | scanned endpoint search |
| GET | `/api/v1/changes?filter=` | change list (breaking/attention/affected/…) |
| GET | `/api/v1/changes/:id` | detail: deterministic impacts separate from AI investigation |
| GET | `/api/v1/changes/:id/artifacts/:name` | investigation packet/decision/log download |
| GET | `/api/v1/github/install-url` | GitHub App installation URL |
| POST | `/api/v1/changes/:id/investigate` | queue investigation |
| POST | `/api/v1/changes/:id/remediate` | queue remediation (requires affected) |
| POST | `/api/v1/changes/:id/create-pr` | draft PR (requires proven) |
| POST | `/api/v1/changes/:id/refresh-pr` | refresh PR state |
| GET | `/api/v1/github/install/callback` | GitHub App setup callback (browser redirect) |
| GET | `/api/v1/pulls`, `POST /api/v1/pulls/:id/refresh` | pull requests |
| GET | `/api/v1/jobs/:id` | job status |
| GET | `/api/v1/settings` | GitHub readiness + AI public status/usage |
| GET | `/api/v1/auth/me` | current user + CSRF token for cookie clients |
| GET | `/api/v1/auth/github` (+ `/callback`) | backend-owned OAuth |
| POST | `/api/v1/auth/logout` | end session |
| POST | `/api/v1/auth/local` | local-operator session (dev only, 404 unless enabled) |
| GET | `/api/v1/auth/bootstrap?token=` | scripted local session (dev only) |
| POST | `/api/v1/settings/agent` | per-account agent override (local dev only) |
| GET | `/api/v1/events` | SSE: job snapshots + progress updates |
| * | `/api/ai/*` | AI settings, BYOK credentials, usage, API keys |
| POST | `/webhooks/github` | HMAC-verified GitHub webhook |
| * | `/api/runner/*`, `/healthz` | signed runner protocol, legacy health |

Errors are JSON `{ "error": "..." }` with 400 validation, 401 auth,
403 scope/CSRF, 404 not found, 409 state conflict, 503 not configured.

## Configuration

Backend (server-side only, in `.env`):

- `INIFORE_SECRET` (legacy `DRIFTLOCK_SECRET` accepted) — encrypts tokens/keys
- `INIFORE_PUBLIC_URL` — backend public origin (OAuth callback base)
- `INIFORE_DATA_DIR` — SQLite + workspaces directory
- `INIFORE_AGENT_CMD` — optional shell agent (hosted AI preferred)
- `INIFORE_MANAGED_AI_*` — Inifore-managed AI provider credential and limits
- `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`,
  `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`
- `INIFORE_AUTO_SYNC_MS`, `INIFORE_AUTOPILOT`, `INIFORE_PROOF_MODE`, runner vars
- `INIFORE_FRONTEND_URL` — where OAuth redirects after login, and the only
  allowed CORS origin for credentialed browser requests

Clients (client-side only):

- Web UI: dev server proxies `/api` to `INIFORE_PROXY_TARGET` (default `http://127.0.0.1:3000`); `?api=` overrides the backend URL directly
- CLI: `INIFORE_API_URL` (default `http://127.0.0.1:3000`) and `INIFORE_API_KEY` (or `--api` / `--key`)
- `INIFORE_API_KEY` is never embedded in browser code

## Boundaries enforced by tests

`test/architecture-boundary.test.ts` fails if:

- the legacy SSR tree/entry point, HTML views, SSR assets, or `web` script
  reappear
- frontend files reference backend modules, `node:sqlite`, server secrets,
  GitHub credentials, or AI provider secrets
- the CLI client imports backend implementation code instead of HTTP
- backend entrypoints import SSR view renderers
- the frontend calls legacy SSR endpoints or form-encoded auth
- `package.json` gains runtime dependencies (zero-dependency architecture)

`test/backend-api.test.ts`, `test/backend-hardening.test.ts`,
`test/backend-crash-recovery.test.ts`, `test/backend-sse.test.ts` and
`test/api-e2e.test.ts` cover auth, workspace isolation, write scopes, CSRF,
state gates, SSE snapshots, network interruption, crash recovery and the full
API journey. A subprocess test spawns real backend + frontend processes and
proves the backend survives frontend shutdown with no SSR server involved.

## Multi-client protocol

Any client (web, CLI, future desktop/IDE) authenticates one of two ways:

1. **GitHub session (browser clients):** `GET /api/v1/auth/github` →
   GitHub → backend callback sets an HttpOnly session cookie.
   `GET /api/v1/auth/me` returns the user plus a CSRF token for cookie
   writes (`X-CSRF-Token` header). `POST /api/v1/auth/logout` ends it.
2. **API key (CLI/desktop/third-party):** create a `dl_live_` key in
   Settings (or `POST /api/ai/keys`). Send `Authorization: Bearer dl_live_…`.
   `read` scope: GETs only. `write` scope: also mutations. Keys are
   workspace-scoped, revocable, rotatable; only hashes are stored.

Local development auth/repos are opt-in via `INIFORE_ALLOW_LOCAL_AUTH` /
`INIFORE_ALLOW_LOCAL_REPOS` and are forced off when `NODE_ENV=production`.
Scripted local login uses `GET /api/v1/auth/bootstrap?token=` with
`INIFORE_BOOTSTRAP_TOKEN`. Cookie writes accept only the backend's own origin
and the configured frontend origin (`INIFORE_FRONTEND_URL`).

Live updates: `GET /api/v1/events` (SSE, bearer or cookie). The backend
sends a `snapshot` event with recent jobs on connect, then `job` events
when status/progress changes, plus a 15s heartbeat. Clients reconnect
with backoff; missed state is recovered from the snapshot and normal
GET endpoints. Backend work never depends on an open SSE connection.

CORS: the backend allows credentialed cross-origin calls only from the
configured frontend origin (`INIFORE_FRONTEND_URL`, default the dev
frontend on :5173). All other origins get no CORS grant. The dev frontend
server proxies `/api` so normal development is same-origin; direct cross-origin
requests with `?api=` use the same allowlist.

## Lifecycle & resilience

Backend startup: load config → open DB → recover/reconcile interrupted
jobs → start worker → start scheduler → serve API. On startup any job still
marked `running` belongs to a dead predecessor and is recovered/marked
failed so it can be retried without phantom execution. The worker also
sweeps stale jobs each tick.
Shutdown: stop scheduler/worker → close HTTP server → close DB.
Jobs are durable SQLite rows; clients may disconnect/reconnect freely
(SSE snapshot on connect, then live job events) and jobs keep executing.

## Change policy

From this point forward, changes should target product behavior,
reliability, security, and test coverage within this architecture. Preserve
existing `/api/v1/*` response shapes and auth behavior where possible; add
new endpoints/fields compatibly and document contract changes. Any proposal
to change the process model, storage ownership, API versioning, or client
boundary must name the concrete requirement or reproducible defect it solves.
