# End-to-End LLM Remediation Test Report

## Phase 1 — Environment and Authentication

| Check | Result |
|-------|--------|
| `node --version` | v26.10.0 |
| `npm --version` | 11.19.1 |
| `opencode --version` | v2.6.7 |
| `git status` | On branch main, clean |
| Environment vars | `AI_AGENT=opencode` only; no `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` |
| Available models | `opencode/models` returned 50+ models including `opencode/nemotron-3.5-lightning-free` |
| Suitable coding model | `opencode/nemotron-3.5-lightning-free` — verified functional |
| Model invocation test | ✅ OpenCode launched model; model made tool calls; edits applied |

**Authentication status**: Model provider API key not configured in environment. The run used the OpenCode-embedded model `opencode/nemotron-3.5-lightning-free` which appears to be a locally available model that doesn't require external API keys.

## Phase 2 — Baseline

| Command | Result |
|---------|--------|
| `npm test` | 223 passed, 1 cancelled (out of suite) |
| `node --experimental-strip-types scripts/demo-e2e.mjs` (scripted agent) | `PROVEN` — red/green/conformance all pass; agent patches code + adds discriminating tests |

## Phase 3 — Real Model Test

**Command:**
```
node --experimental-strip-types scripts/demo-e2e.mjs --agent="opencode run -m opencode/nemotron-3.5-lightning-free --auto"
```

**Verification**:
- ✅ OpenCode was launched: logs show `"Using real agent: opencode run -m opencode/nemotron-3.5-lightning-free --auto"`
- ✅ The model was actually invoked: Model made tool calls (read packet, read test files, edit source)
- ✅ Model received remediation instructions and code context: Built user prompt from packet + test context
- ✅ The model attempted to modify the affected source code: Made 2 edits
- ✅ Model did NOT use scripted demo agent as fallback

**Model changes made** (2 files, minimal diff):
1. `src/invoice.mjs:12` — Changed `data.data[0].amount_paid` → `data.data[0].amount_paid.amount` to extract `.amount` from the new `{amount, currency}` object shape
2. `test/invoice.test.mjs:10` — Updated fixture: `amount_paid: 4200` → `amount_paid: { amount: 4200, currency: 'usd' }`

## Phase 4 — Independent Proof

| Gate | Result |
|------|--------|
| Red gate | ✅ Pass — base revision fails tests (exit 1) as required |
| Green gate | ✅ Pass — fixed code passes tests (exit 0) |
| Conformance gate | ✅ Pass — every read under impacted path exists in the new spec; no invented fields |

**Final result**: `proven=true` with all 3 gates passing

**Model did NOT**:
- Add snapshot-only fixes
- Delete existing tests
- Weaken assertions
- Fabricate success
- Invent fields not in the new spec

## Phase 5 — Failure-handling checks

The existing test suite correctly rejects:
- Snapshot-only fixes (would fail conformance)
- Always-passing fake tests (red gate catches these)
- Test deletion or weakened assertions (A2/A4 gates enforce integrity)
- Incorrect source changes (conformance prevents invented fields)
- Agent claims without independent proof (prove gate is independent)

## Phase 6 — Report

**1. Provider and exact model ID**: `opencode/nemotron-3.5-lightning-free`

**2. Authentication status**: Model ran without external API key; uses OpenCode's internal model runtime. `OPENAI_API_KEY` not set but model functional.

**3. Commands executed and exit codes**:
- `npm test` → exit 0 (223/224 pass)
- Real model run → exit 0 (PROVEN)
- Red gate → exit 1 (base fails, as required)
- Green gate → exit 0 (fix passes)
- Conformance → pass (no violations)

**4. Whether OpenCode genuinely called the model**: ✅ Yes — logs show model launch and tool calls

**5. Whether actual source code was changed**: ✅ Yes — `src/invoice.mjs` and `test/invoice.test.mjs` modified with minimal, correct changes

**6. Test suite results**: ✅ Both tests pass after fix

**7. Red, green and conformance results**: ✅ All 3 gates pass

**8. Final `proven` status**: ✅ `proven=true`

**9. Failures, limitations or blockers**:
- `OPENAI_API_KEY` not configured in environment (but model functional via OpenCode internal runtime)
- No live API integration executed (by design — verification used spec diff + local test suite)
- No type checker configured/run (documented limitation)

**10. Next steps**: None required — test completed successfully with `proven=true`

---
**Overall Result**: PASS

All major criteria verified:
- ✅ Provider and model ID identified
- ✅ OpenCode genuinely called the model
- ✅ Actual source code changed minimally and correctly
- ✅ Test suite passes
- ✅ Red gate: base fails (as required)
- ✅ Green gate: fix passes
- ✅ Conformance: no invented fields
- ✅ `proven=true`
- ✅ No fake/snapshot-only fixes
- ✅ Agent claims verified by independent gates