import type { Contract, Impact } from '../contract/types.ts';
import { allResponseShapes, parseSpec } from '../observer/specDiff.ts';

export interface ConformanceViolation {
  file: string;
  line: number;
  /** The field chain the fixed code reads. */
  reads: string;
  eventPath: string;
  reason: 'removed' | 'not-in-spec';
  detail: string;
}

export interface GateResult {
  name: 'red' | 'green' | 'conformance';
  passed: boolean;
  detail: string;
}

export interface ProofReport {
  gates: GateResult[];
  proven: boolean;
}

/**
 * Static half of the proof: every read the fixed code still makes under an
 * impacted path must exist somewhere in the new spec. Presence is checked
 * against the whole document rather than one endpoint, because a contract
 * records the URL it calls but not which spec path serves it, and guessing
 * wrong would report false violations. Pure — the caller supplies the
 * re-captured contracts and the fetched spec bodies.
 */
export function checkConformance(
  impacts: readonly Impact[],
  current: readonly Contract[],
  newBodies: Readonly<Record<string, string>>,
): ConformanceViolation[] {
  const out: ConformanceViolation[] = [];
  const seen = new Set<string>();

  for (const impact of impacts) {
    if (impact.event.category !== 'schema') continue;
    const doc = parseSpec(newBodies[impact.event.source] ?? '');
    if (!doc) continue;
    const shapes = allResponseShapes(doc);
    const reads = impact.field.path;

    for (const field of fieldsExtending(current, impact.contract.file, reads)) {
      const key = `${field.line}:${field.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (inShapes(shapes, field.path)) continue;
      out.push({
        file: impact.contract.file,
        line: field.line,
        reads: field.path,
        eventPath: impact.event.path,
        reason: field.path === reads ? 'removed' : 'not-in-spec',
        detail: field.path === reads
          ? `code still reads .${reads}, absent from the new spec`
          : `code reads .${field.path}, not present in the new spec`,
      });
    }
  }
  return out;
}

/**
 * Evaluates the three proof gates. Red must fail on the base revision,
 * green must pass on the fixed code, and conformance must be clean; only
 * then is the fix proven.
 */
export function evaluateProof(input: {
  base: string;
  redExit: number | null;
  greenExit: number | null;
  violations: readonly ConformanceViolation[];
}): ProofReport {
  const gates: GateResult[] = [];

  gates.push(input.redExit === null
    ? { name: 'red', passed: false, detail: 'base revision could not be tested' }
    : input.redExit !== 0
      ? {
          name: 'red',
          passed: true,
          detail: `base ${input.base}: tests failed (exit ${input.redExit}) as required`,
        }
      : {
          name: 'red',
          passed: false,
          detail: `base ${input.base}: tests passed — the fix does not change test outcomes`,
        });

  gates.push(input.greenExit === 0
    ? { name: 'green', passed: true, detail: 'fixed code: tests passed (exit 0)' }
    : {
        name: 'green',
        passed: false,
        detail: `fixed code: tests ${input.greenExit === null ? 'did not run' : `failed (exit ${input.greenExit})`}`,
      });

  gates.push(input.violations.length === 0
    ? {
        name: 'conformance',
        passed: true,
        detail: 'every read under an impacted path exists in the new spec',
      }
    : {
        name: 'conformance',
        passed: false,
        detail: input.violations
          .map((hit) => `${hit.file}:${hit.line} ${hit.detail}`)
          .join('; '),
      });

  return { gates, proven: gates.every((gate) => gate.passed) };
}

/** Current fields in `file` that read `path` itself or extend it. */
function fieldsExtending(
  current: readonly Contract[],
  file: string,
  path: string,
): { path: string; line: number }[] {
  const out: { path: string; line: number }[] = [];
  for (const contract of current) {
    if (contract.file !== file) continue;
    for (const field of contract.fields) {
      const same = field.path === path;
      const child = field.path.startsWith(`${path}.`)
        || field.path.startsWith(`${path}[`);
      if (same || child) out.push({ path: field.path, line: field.line });
    }
  }
  return out;
}

/** `assets[0].x` and shape key `GET /a 200.assets[].x` share a suffix. */
function inShapes(
  shapes: Readonly<Record<string, { type: string }>>,
  path: string,
): boolean {
  const normalized = path.replace(/\[\d+\]/g, '[]');
  return Object.keys(shapes).some(
    (key) => key === normalized || key.endsWith(`.${normalized}`),
  );
}
