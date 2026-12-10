# inifore

DriftLock: point it at any git repo and get the API inventory, watch provider specs and changelogs for drift, and tie each drift event to the code that reads the field. No dependencies, no AI. Node 22.18+ runs it as-is.

```bash
node src/cli.ts ~/some-repo                     # summary to stdout
node src/cli.ts ~/some-repo --out .driftlock    # also write inventory.json + inventory.md
node src/cli.ts ~/some-repo --skip tests,static # drop directories from the walk
node src/contract.ts ~/some-repo                # record what each call site expects
node src/observe.ts ~/some-repo --update        # establish the baseline, then diff on a schedule
node src/brief.ts ~/some-repo                   # fix brief for the agent
node src/prove.ts ~/some-repo --base <rev>      # prove the patch, exit 0 only when proven
npm test                                        # 69 unit tests, node:test, no network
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

## Observer

The second stage polls a provider's spec and changelog against a stored baseline.

```bash
node src/cli.ts ~/repo --out .driftlock     # scan first, so providers are known
node src/observe.ts ~/repo --update          # establish or refresh the baseline
node src/observe.ts ~/repo                   # diff against it, exit 1 on breaking
```

Options:

```text
--watch=<url>      add a source, kind is inferred from the URL
--baseline <file>  baseline path, defaults to <repo>/.driftlock/baseline.json
--out <dir>        write drift.json
--update           keep the new baseline, without it the run is read only
--quiet            summary only
```

Sources come from three places, deduped by id: `--watch`, `.driftlock/watch.json`, and the provider rollup in `inventory.json`. Each source is a conditional GET, so an ETag match skips the diff entirely.

Severity comes from structure, not opinion: a removed endpoint, a changed type, or a newly required request parameter is breaking; a scheduled change in a changelog is a warning; an added optional property is info. Changelog entries are classified by keyword, since prose only carries severity in its wording.

Run it from cron or a systemd timer. The observer never loops on its own.

```cron
*/30 * * * * cd ~/repo && node ~/inifore/src/observe.ts . --update --out .driftlock
```

Exit codes: `0` clean, `1` breaking drift, `2` no sources configured.

## Contract capture

The third stage records what each call site actually reads from a response, so a spec change can be tied to the exact file and line it breaks.

```bash
node src/contract.ts ~/repo             # writes <repo>/.driftlock/contracts.json
node src/observe.ts ~/repo              # events now come with IMPACT lines
```

What it captures, per binding (`data = await res.json()`, `data = response.json()`, `z.object({...})`): the destructured keys, every property chain read off the binding (`user.profile.email`, `choices[0].message.content`), and zod field types. Python and TypeScript/JavaScript are both covered. Provider attribution comes from the URL, import, or host literal nearest the call, with a file level fallback for relative paths like `/chat/completions`.

The observer joins `drift.json` events against these contracts: a removed or retyped field prints `IMPACT <file>:<line> reads .<field> <- <event>` and lands in `drift.json` as an `impacts` array. A contract only binds when its provider agrees with the event's, so a Stripe change never points at a Twilio call site.

```text
--contracts <file>  contracts path, defaults to <repo>/.driftlock/contracts.json
```

## Agent gate

The fourth stage turns confirmed drift into a fix a machine can verify. Nothing here calls a model — inifore stays deterministic and dependency free. An LLM agent you choose writes the patch from the brief; inifore proves the result.

```bash
node src/brief.ts ~/repo --out .driftlock   # structured fix brief for the agent
node src/prove.ts ~/repo --base <rev>       # prove the patch, exit 0 only when proven
```

`brief` joins drift events to the captured contracts and reads the new spec, then emits one task per read site: the file and line, the field chain it reads, confidence and provider, every breaking change behind it, and the field's new type with its properties — `purchase_cost` is now `object` with `.amount: number` and `.currency: string`. That is everything the agent needs to write the patch.

`prove` runs three gates on the patched working tree:

1. **red** — the impacted source files are reverted to `--base` and the same tests must fail. If they pass, the tests do not discriminate and nothing is proven. Test files are never reverted: the suite is the instrument of the proof, not its subject.
2. **green** — the fix is restored and the tests must pass.
3. **conformance** — every read the fixed code still makes under an impacted path must exist somewhere in the new spec, so a patch cannot invent a field.

Exit codes: `0` proven, `1` a gate failed, `2` proof could not run (no impacts, unknown base revision, unreachable source).

```text
--base <rev>   pre-fix revision for the red gate, required
--test <cmd>   test command, defaults to `npm test`
--out <dir>    write brief.json or proof.json
--json         print the brief as JSON on stdout
--quiet        no output, exit code only
```

## Roadmap

Step 1 (shipped): the initializer above.

Step 2 (shipped): the observer above.

Step 3 (shipped): contract capture above.

Step 4 (shipped): the agent gate above — a deterministic brief for an LLM agent, and the red/green/conformance proof.

Step 5: **automation**. Run the brief through an agent in an isolated worktree and open the PR once `prove` returns 0.

## Layout

```
src/cli.ts            scan entry: argument parsing, output writing
src/observe.ts        observer entry: sources, baseline, exit codes
src/contract.ts       contract capture entry: bindings and fields
src/brief.ts          fix brief entry: events, contracts, new spec shapes
src/prove.ts          proof entry: red, green, conformance gates
src/scan.ts           runs the walk plus every detector, groups by provider
src/walk.ts           dependency and lockfile aware file walk
src/providers.ts      URL, package, and text to provider attribution
src/report.ts         console summary and markdown report
src/detectors/        one file per consumption pattern
src/observer/         baseline, spec diff, text diff, fetch, orchestration
src/contract/         call site capture and drift to code matching
src/agent/            pure brief builder and proof evaluation
test/                 node:test unit tests, no network
```
