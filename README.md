# inifore

DriftLock **initializer**: point it at any git repo and get two things back, the API inventory and the state of the codebase. No dependencies, no AI, no network. Node 22.18+ runs it as-is.

```bash
node src/cli.ts ~/some-repo                     # summary to stdout
node src/cli.ts ~/some-repo --out .driftlock    # also write inventory.json + inventory.md
node src/cli.ts ~/some-repo --skip tests,static # drop directories from the walk
npm test                                         # 15 unit tests, node:test
```

## What it finds

Every finding carries `file:line`, the source line, the target (URL, package, route, env var), and a provider when one could be attributed.

| Pattern | Signals |
| --- | --- |
| Direct HTTP | HTTP client calls and absolute API URLs, doc and fixture hosts filtered out |
| SDK | provider packages in the manifest, plus every import site |
| Generated client | generated paths, codegen tools, and the spec files themselves |
| GraphQL | client libraries, operation calls, schema files |
| RPC / gRPC | proto definitions, gRPC and Connect clients |
| Webhook | event routes, signature verification, provider signature headers |
| Streaming | WebSocket and SSE endpoints, message handlers |
| Env var | every config and credential read, classified and attributed |
| Spec file | OpenAPI/Swagger files, the cheapest baseline to diff |

The taxonomy follows the DriftLock consumption matrix: the same API is consumed through HTTP, SDKs, generated clients, GraphQL, RPC, webhooks, brokers, and streams, and each needs its own detector.

## Output

`inventory.json` is the machine contract: repo, scan time, git state (branch, HEAD, dirty), file count, findings, per-pattern counts, and a provider rollup with changelog and spec URLs for each provider found.

`inventory.md` is the human report: counts by pattern, a provider table, then per-provider finding tables.

## Roadmap

Step 1 (shipped): the initializer above.

Step 2: **observer**. Diff a provider's OpenAPI spec and changelog against a stored baseline on a schedule, and compare live response shapes against the recorded contract.

Step 3: **contract capture**. Record the response shape each call site expects, so a change can be tied to the exact code that breaks.

Step 4: **agent**. On confirmed drift, open an isolated copy of the repo, patch the affected call sites, run the tests, and open a PR.

## Layout

```
src/cli.ts          argument parsing, output writing
src/scan.ts         runs the walk plus every detector, groups by provider
src/walk.ts         dependency and lockfile aware file walk
src/providers.ts    URL, package, and text to provider attribution
src/report.ts       console summary and markdown report
src/detectors/      one file per consumption pattern
test/               node:test unit tests
```
