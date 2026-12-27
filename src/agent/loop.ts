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

export interface AgentSelfProof {
  claimed: boolean;
  passed: boolean;
  testCommand: string | null;
  notes: string[];
  commands: string[];
}

export interface RemediationReport {
  /** True only when deterministic gates passed and test integrity is preserved. */
  proven: boolean;
  /** True when the agent attested success (never sufficient for proven/PR). */
  attested: boolean;
  /** True when a human should review/escalate (not proven, stuck, or unsafe). */
  needsHumanReview: boolean;
  /** Machine-readable reason for stopping. */
  stopReason: 'proven' | 'max_rounds' | 'gates_failed' | 'no_changes' | 'unsafe_attested';
  rounds: RoundResult[];
  changedFiles: string[];
  integrity: TestIntegrity;
  proof: ProofReport | null;
  unverified: string[];
  agentProof: AgentSelfProof | null;
  proofMode: 'deterministic' | 'agent_driven' | 'agent_attested_unsafe';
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
  agentProof?: AgentSelfProof | null;
  proofMode?: RemediationReport['proofMode'];
  trustAgentProof?: boolean;
}): RemediationReport {
  const proof = input.proof;
  const agentProof = input.agentProof ?? null;
  const proofMode = input.proofMode ?? (input.trustAgentProof ? 'agent_attested_unsafe' : 'deterministic');
  const proven = proof !== null && proof.proven && input.integrity.preserved;
  const attested = agentProof?.claimed === true && agentProof.passed === true && input.integrity.preserved;
  const unverified = deriveUnverified({
    proof,
    changedFiles: input.changedFiles,
    hadTypecheck: input.hadTypecheck === true,
    ranLiveIntegration: input.ranLiveIntegration === true,
  });
  if (input.trustAgentProof) {
    unverified.unshift('UNSAFE MODE: agent attestation was recorded, but it does NOT satisfy proof. Deterministic gates are required for proven/PR.');
  }
  if (agentProof?.claimed) {
    unverified.push(`Agent self-proof claimed ${agentProof.passed ? 'pass' : 'fail'}${agentProof.testCommand ? ` (test: ${agentProof.testCommand})` : ''}.`);
  }
  if (proofMode === 'agent_driven') {
    unverified.push('Agent-chosen verification command was recorded/executed as evidence only; authoritative configured tests/gates were used for proof.');
  }
  if (attested && !proven) {
    unverified.push('Agent attestation present but deterministic verification did not pass; status is not proven.');
  }
  const stopReason: RemediationReport['stopReason'] = proven
    ? 'proven'
    : (attested && !proven ? 'unsafe_attested' : (input.changedFiles.length === 0 ? 'no_changes' : (input.rounds.length > 0 ? 'gates_failed' : 'max_rounds')));
  const needsHumanReview = !proven;
  if (needsHumanReview) {
    unverified.push(`Human review required (stopReason=${stopReason}).`);
  }
  return {
    proven,
    attested,
    needsHumanReview,
    stopReason,
    rounds: [...input.rounds],
    changedFiles: [...input.changedFiles],
    integrity: input.integrity,
    proof,
    unverified,
    agentProof,
    proofMode,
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
  lines.push(`Proof mode: ${report.proofMode}`);
  lines.push(`Attested by agent: ${report.attested ? 'yes' : 'no'}`);
  lines.push(`Needs human review: ${report.needsHumanReview ? 'yes' : 'no'} (${report.stopReason})`);
  if (report.agentProof) {
    lines.push(`Agent self-proof: ${report.agentProof.claimed ? (report.agentProof.passed ? 'claimed pass' : 'claimed fail') : 'not provided'}`);
  }
  lines.push('Unverified / caveats:');
  for (const item of report.unverified) lines.push(`  - ${item}`);
  return lines.join('\n');
}
