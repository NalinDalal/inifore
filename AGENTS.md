# AGENTS.md

Read this before changing inifore.

## Ground rules

1. **Zero runtime dependencies.** Node's standard library only. TypeScript runs through Node's own type stripping, so there is no build step and no `node_modules`. A new dependency is a design failure here.
2. **One detector, one file.** Each consumption pattern in `src/detectors/` owns one file and exports one function. Add a pattern by adding a file and one line in `src/detectors/index.ts`.
3. **Detectors are pure.** `(files: readonly SourceFile[]) => Finding[]`. No filesystem access, no network, no clock. That is what makes them testable in milliseconds.
4. **Findings must be evidence.** Every finding carries `file:line` and the source line it came from. An unsourced claim is not a finding.
5. **Noise is a bug.** Doc links, lockfiles, fixture hosts, and prose mentions of `fetch` have all shipped as false positives. If a scan of a real repo looks inflated, fix the filter and add a test for it.

## Conventions

- Files and functions camelCase, types PascalCase, constants UPPER_SNAKE_CASE.
- No `any`, no type assertions. Narrow unknown values with type guards.
- Early returns over nesting, options objects over long parameter lists.
- Comments explain why, not what.

## Verify before you commit

```bash
npm test          # must stay green, 15 tests
node src/cli.ts ~/nerdbot   # run against a real repo, read the output for noise
```

## Roadmap state

Step 1 (initializer) is shipped. Step 2 (observer) and Step 3 (contract capture) are planned, see README. Do not start the agent before contracts exist; a fix generator without recorded expectations guesses.
