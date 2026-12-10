import type { ProofReport } from './prove.ts';

export interface TestIntegrity {
  preserved: boolean;
  missingTitles: string[];
  addedTitles: string[];
}

export interface RoundResult {
  round: number;
  testExit: number | null;
  proof: ProofReport | null;
  note: string;
}

export interface RemediationReport {
  proven: boolean;
  rounds: RoundResult[];
  changedFiles: string[];
  integrity: TestIntegrity;
  proof: ProofReport | null;
  unverified: string[];
}

export function extractTestTitles(content: string): string[] {
  const out: string[] = [];
  const re = /\b(?:it|test)\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const title = match[2].trim();
    if (title) out.push(title);
  }
  return out;
}

export function assessTestIntegrity(before: readonly string[], after: readonly string[]): TestIntegrity {
  const afterSet = new Set(after);
  const beforeSet = new Set(before);
  const missingTitles = before.filter((title) => !afterSet.has(title));
  const addedTitles = after.filter((title) => !beforeSet.has(title));
  return { preserved: missingTitles.length === 0, missingTitles, addedTitles };
}

export function deriveUnverified(input: {
  proof: ProofReport | null;
  changedFiles: readonly string[];
  hadTypecheck: boolean;
  ranLiveIntegration: boolean;
}): string[] {
  const out: string[] = [];
  if (!input.ranLiveIntegration) {
    out.push('No live API integration was executed; verification used the spec diff, captured contracts, and the local test suite only.');
  }
  if (!input.hadTypecheck) {
    out.push('No type checker was configured/run; structural type safety is not independently verified.');
  }
  if (!input.proof) {
    out.push('Proof gates did not run to completion.');
  } else {
    const red = input.proof.gates.find((gate) => gate.name === 'red');
    if (red?.passed) {
      out.push('The red gate proves the suite discriminates between base and fix, but does not identify which specific tests failed on the base revision.');
    }
    if (!input.proof.proven) {
      out.push('One or more proof gates failed; the fix is not proven.');
    }
  }
  if (input.changedFiles.length === 0) {
    out.push('No file changes were detected.');
  }
  return out;
}

export function buildReport(input: {
  rounds: readonly RoundResult[];
  changedFiles: readonly string[];
  integrity: TestIntegrity;
  proof: ProofReport | null;
  hadTypecheck?: boolean;
  ranLiveIntegration?: boolean;
}): RemediationReport {
  const proof = input.proof;
  const proven = proof !== null && proof.proven && input.integrity.preserved;
  return {
    proven,
    rounds: [...input.rounds],
    changedFiles: [...input.changedFiles],
    integrity: input.integrity,
    proof,
    unverified: deriveUnverified({
      proof,
      changedFiles: input.changedFiles,
      hadTypecheck: input.hadTypecheck === true,
      ranLiveIntegration: input.ranLiveIntegration === true,
    }),
  };
}

export function formatReport(report: RemediationReport): string {
  const lines: string[] = [];
  lines.push(report.proven ? 'REMEDIATION PROVEN' : 'REMEDIATION NOT PROVEN');
  lines.push(`Rounds: ${report.rounds.length}`);
  lines.push(`Changed files: ${report.changedFiles.length}`);
  for (const file of report.changedFiles) lines.push(`  - ${file}`);
  lines.push(`Test integrity: ${report.integrity.preserved ? 'preserved' : 'BROKEN'}`);
  if (report.integrity.missingTitles.length > 0) {
    lines.push('Missing test titles:');
    for (const title of report.integrity.missingTitles) lines.push(`  - ${title}`);
  }
  if (report.integrity.addedTitles.length > 0) {
    lines.push('Added test titles:');
    for (const title of report.integrity.addedTitles) lines.push(`  - ${title}`);
  }
  if (report.proof) {
    for (const gate of report.proof.gates) {
      lines.push(`${gate.passed ? 'PASS' : 'FAIL'} ${gate.name}: ${gate.detail}`);
    }
  }
  lines.push('Unverified / caveats:');
  for (const item of report.unverified) lines.push(`  - ${item}`);
  return lines.join('\n');
}
