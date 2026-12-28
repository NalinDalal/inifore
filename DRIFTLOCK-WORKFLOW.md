# DriftLock Workflow: Detect Drift & Apply Fix Patches

## Overview

DriftLock is a "Dependabot for APIs" — it detects provider API contract changes, finds affected code in customer repos, applies fixes with an agent, and verifies them independently before packaging a draft PR.

**Safety model:** DriftLock never trusts the agent's claim. Deterministic evidence is collected by the engine; the agent edits; proof gates decide.

---

## Step-by-Step Workflow

### Step 1: Initialize the Repository
```bash
node src/cli.ts init <repo> --out .driftlock --baseline
```

**What it does:**
- Scans the repo for third-party API/SDK usage (`src/scan.ts`)
- Captures call-site contracts (`src/contract/capture.ts`)
- Discovers provider contract sources (Stripe, GitHub, Slack built-in; others need `.driftlockrc.json`)
- Fetches specs and establishes a baseline snapshot in `.driftlock/baseline.json`
- Writes `inventory.json`, `contracts.json`, `watch.json`, `discovery.json`

**Output:** `.driftlock/` directory with all pipeline artifacts.

---

### Step 2: Observe for Drift (Detect Changes)
```bash
node src/observe.ts <repo> --watch=<spec-url> --baseline .driftlock/baseline.json --watch-only --update
```

**Or via CLI:**
```bash
node src/cli.ts observe <repo> --watch=http://127.0.0.1:4010/spec.json --baseline .driftlock/baseline.json --watch-only --update
```

**What it does:**
- Fetches current spec from the provider source
- Diffs against the baseline (before/after)
- Identifies breaking changes/events (e.g., `POST /webhooks/account.updated 200.data.object.requirements.errors`)
- Matches impacts to code via contract capture: `matchImpacts(contracts, result.events)` (`src/agent/gather.ts:42`)
- Outputs: drift events, impacted call sites, baseline establishment status

**Key output:** `.driftlock/drift.json` with events + impacts, plus console logs like:
```
15 events, 3 breaking, 7 impact(s)
IMPACT   src/webhook.mjs:16 reads .requirements.errors [high] <- .requirements.errors
```

---

### Step 3: Build the Fix Brief (Context for the Agent)
```bash
node src/cli.ts brief <repo> --watch=<spec-url> --baseline .driftlock/baseline.json
```

**Or:**
```bash
node src/brief.ts <repo> --watch=http://127.0.0.1:4010/spec.json --baseline .driftlock/baseline.json
```

**What it does:**
- Builds a `FixBrief` with one `BriefTask` per impacted read site (`src/agent/brief.ts:47`)
- Each task tells the agent:
  - What file/line reads what field (`file:line reads .field.path`)
  - What the old type was, what the new type/shape is now
  - Representative fixture from the new spec shape (sample JSON)
- Includes `acceptanceCriteria` (7 checks the fix must satisfy)

**Output:** `.driftlock/packet.md` and `.driftlock/packet.json` — the fix packet the agent works from.

**Packet contents** (from `src/packet.ts`):
- `brief.tasks`: Map of `file:line` → new shape, properties, changes
- `impacts`: All deterministic contract diff impacts with `file:line` evidence
- `sourceFiles`: Excerpts of affected source files (with `file:line` context)
- `testFiles`: Existing test titles and content
- `acceptanceCriteria`: 7 required/review checks (A1–A7)
- `representativeFixture`: Sample JSON from the new spec shape

**Acceptance criteria (from `src/packet.ts:183`):**
| ID | Required? | Check |
|----|-----------|-------|
| A1 | ✅ | Test suite passes: `${testCommand}` exits 0 |
| A2 | ✅ | Every pre-existing test title is still present (do not delete/weaken) |
| A3 | ✅ | At least one test exercises the new API shape (discriminating test) |
| A4 | ✅ | Proof gates pass: red (base fails), green (fix passes), conformance (no invented fields) |
| A5 | ✅ | Patch reads only fields that exist in the new spec; no invented properties |
| A6 | ⚠️ | Changes limited to impacted source files and tests |
| A7 | ✅ | Pre-existing tests remain (integrity checklist) |

---

### Step 4: Run the Remediation Loop (Agent Patches + Proof)
```bash
node src/fix.ts <repo> \
  --watch=<spec-url> \
  --baseline .driftlock/baseline.json \
  --agent "<fix-cmd>" \
  --base HEAD \
  --test "npm test" \
  --allow-dirty
```

**Example:**
```bash
node src/fix.ts ~/my-repo \
  --watch=http://127.0.0.1:4010/spec.json \
  --baseline .driftlock/baseline.json \
  --agent "node --experimental-strip-types src/agent/invoke.ts" \
  --base HEAD \
  --test "node --test test/" \
  --allow-dirty
```

**What happens (the full loop in `src/agent/fixRun.ts`):**

1. **Gather drift** — already done in Step 2
2. **Build packet** — already done in Step 3
3. **Run agent** (2 rounds max):
   - **Shell-agent path**: Runs `--agent` command with a prompt built from the packet (`src/agent/fixRun.ts:457`)
   - **LLM tool-loop path**: Uses `createLlmToolStep` with tool runtime (`fixRun.ts:393`)
   - Agent edits source code and tests to fix the API shape change
4. **After each round, run proof gates** (`runGates` → `runGates` → `gateRun.ts:257`):
   - **Red gate**: Revert impacted files to base revision, run tests → **must fail** (proves tests discriminate between base and fix)
   - **Green gate**: Restore fix, run tests → **must pass**
   - **Conformance gate**: Verify every read under impacted path exists in the new spec (`src/prove.ts:33`)
5. **If all gates pass** → `proven=true`, remediation is verified
6. **If any gate fails** → agent gets feedback (`feedback.txt`), retries (max 2 rounds)

**Key safety properties:**
- The agent **never grades its own work** (AGENTS.md: "Agents never grade their own work")
- The red gate reverts files and shows tests still pass without the fix → proves the fix is needed
- The conformance gate verifies no invented fields — "no fields that are not present in the new spec"
- Human review required before merge — never auto-merge/deploy

**Output:** `.driftlock/remediation.json` + `.driftlock/trace.json` + console report:
```
REMEDIATION NOT PROVEN (2/3 gates)
Rounds: 2
Changed files: 1 (src/webhook.mjs)
Test integrity: preserved
red: FAIL base HEAD: tests passed — the fix does not change test outcomes
green: PASS fixed code: tests passed (exit 0)
conformance: FAIL code reads .requirements.errors, absent from the new spec
stopReason: gates_failed
```

---

### Step 5: Independent Verification (Prove the Fix)
```bash
node src/prove.ts <repo> --base HEAD --test "node --test test/"
```

**What it does (independently from the agent):**
- Runs the same three proof gates red/green/conformance
- **Red gate**: Reverts impacted files to base, runs test suite. Must exit non-zero.
- **Green gate**: Runs test suite with fix applied. Must exit 0.
- **Conformance gate**: Recaptures current contracts, checks every read under impacted paths exists in the new spec (`src/prove.ts:checkConformance`)
- Reports: `PROVEN (3/3 gates)` or `NOT PROVEN (x/y gates)`

**This is the critical independence check:** The prove CLI runs completely independently — it re-reads the repo state, re-captures contracts, and runs the test suite from scratch. It does not trust the agent's changes.

**Exit codes:**
- `0` — all 3 gates passed, fix is proven
- `1` — a gate failed
- `2` — proof could not run

---

### Step 6: Package PR (Only If Proven)
```bash
node src/pr.ts <repo> --base HEAD --create
```

**What it does:**
- Refuses to create PR unless remediation is proven (checks `proven` from prove step)
- Creates a local PR body/artifact for human review
- Never auto-merges or deploys

**If not proven:**
```
PR BLOCKED — remediation not proven
Reason: gates_failed / no_changes / max_rounds
```

---

## Minimal Working Example (Complete Cycle)

```bash
# 1. Initialize
node src/cli.ts init ~/my-repo --out .driftlock --baseline

# 2. Observe drift
node src/observe.ts ~/my-repo \
  --watch=http://127.0.0.1:4010/spec.json \
  --baseline .driftlock/baseline.json \
  --watch-only --update

# 3. Build brief
node src/cli.ts brief ~/my-repo \
  --watch=http://127.0.0.1:4010/spec.json \
  --baseline .driftlock/baseline.json

# 4. Run remediation loop
node src/fix.ts ~/my-repo \
  --watch=http://127.0.0.1:4010/spec.json \
  --baseline .driftlock/baseline.json \
  --agent "node --experimental-strip-types src/agent/invoke.ts" \
  --base HEAD \
  --test "node --test test/" \
  --allow-dirty

# 5. Independent prove
node src/prove.ts ~/my-repo --base HEAD --test "node --test test/"

# 6. If proven → package PR
node src/pr.ts ~/my-repo --base HEAD --create
```

---

## What You Were Likely Forgetting

Based on the codebase and your message "i am kinda forgetting something," here are the most common omissions:

### 1. **Forgetting to establish a baseline first**
   - You cannot detect drift without a before/after comparison
   - Must run `init --baseline` first to create `.driftlock/baseline.json`
   - The `observe` command reads this baseline to diff against the current spec

### 2. **Forgetting the independent prove step**
   - The agent patches code, but you must independently verify
   - `node src/prove.ts` runs red/green/conformance gates completely independently
   - **This is the safety gate:** Without it, you cannot claim `proven=true`
   - Latest real-model Phase 5 run showed the model made 0 tool calls — prove gates are what actually validate the fix

### 3. **Forgetting the agent is external (zero-dep)**
   - `inifore never calls an LLM (zero-dep)` (AGENTS.md)
   - The agent is an external command (`--agent "<cmd>"`)
   - DriftLock itself is pure deterministic logic; the agent is plugged in from outside
   - You supply the fix command; DriftLock runs it and proves the result

### 4. **Forgetting acceptance criteria A3 + A4 are the discriminating tests**
   - A3: At least one test exercises the new API shape (would fail on old code)
   - A4: All three proof gates must pass (red, green, conformance)
   - Both must pass for the fix to be proven and a PR to be created

### 5. **Forgetting conformance checks invented fields**
   - Conformance gate (`src/prove.ts:checkConformance`) verifies every field the code reads exists in the new spec
   - If the agent adds `.foo` but the new spec doesn't have `foo`, conformance fails
   - This prevents the agent from "hallucinating" fields

### 6. **Forgetting the red gate must fail**
   - The red gate reverts impacted files to base and runs tests
   - It **must** fail (exit ≠ 0) — this proves the test suite discriminates between base and fixed code
   - If red gate passes (tests still pass on base), the fix isn't actually needed or the impact mapping is wrong

---

## Quick Checklist

- [ ] `node src/cli.ts init <repo> --out .driftlock --baseline` — repo scanned, contracts captured, baseline established
- [ ] `node src/observe.ts <repo> --watch=<url> --baseline .driftlock/baseline.json --watch-only --update` — drift detected, impacts mapped
- [ ] `node src/cli.ts brief <repo> --watch=<url> --baseline .driftlock/baseline.json` — fix brief built, packet written
- [ ] `node src/fix.ts <repo> --watch=<url> --baseline .driftlock/baseline.json --agent "<cmd>" --base HEAD --test "npm test"` — agent patches + proof gates run
- [ ] `node src/prove.ts <repo> --base HEAD --test "npm test"` — independent proof: must show `PROVEN (3/3 gates)`
- [ ] Only then: `node src/pr.ts <repo> --base HEAD --create` — PR packaged for human review

**Never skip step 5.** The prove gate is what makes DriftLock safe: it independently verifies the fix before any PR artifact is generated.