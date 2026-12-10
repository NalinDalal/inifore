import type { RemediationReport } from './loop.ts';

export interface PrPackage {
  title: string;
  body: string;
  branch: string;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'fix';
}

export function buildPrPackage(input: {
  report: RemediationReport;
  base: string;
  sourceId?: string | null;
}): PrPackage {
  const firstFile = input.report.changedFiles.find((file) => !file.startsWith('.driftlock/')) ?? 'api-drift';
  const branch = `driftlock/${slug(firstFile)}-${Date.now().toString(36)}`;
  const title = `fix: remediate API drift (${slug(firstFile)})`;
  const lines: string[] = [];
  lines.push('## Summary');
  lines.push('');
  lines.push('Automated remediation prepared by Inifore. This PR is proposed only after independent verification gates passed.');
  lines.push('');
  lines.push(`- Base: \`${input.base}\``);
  if (input.sourceId) lines.push(`- Source: \`${input.sourceId}\``);
  lines.push(`- Proven: ${input.report.proven ? 'yes' : 'no'}`);
  lines.push(`- Rounds: ${input.report.rounds.length}`);
  lines.push('');
  lines.push('## Changed files');
  for (const file of input.report.changedFiles.filter((file) => !file.startsWith('.driftlock/'))) {
    lines.push(`- \`${file}\``);
  }
  lines.push('');
  lines.push('## Verification');
  if (input.report.proof) {
    for (const gate of input.report.proof.gates) {
      lines.push(`- ${gate.passed ? 'PASS' : 'FAIL'} **${gate.name}**: ${gate.detail}`);
    }
  } else {
    lines.push('- No proof report available.');
  }
  lines.push('');
  lines.push('## Test integrity');
  lines.push(`- Preserved: ${input.report.integrity.preserved ? 'yes' : 'no'}`);
  if (input.report.integrity.addedTitles.length > 0) {
    lines.push('- Added tests:');
    for (const title of input.report.integrity.addedTitles) lines.push(`  - ${title}`);
  }
  if (input.report.integrity.missingTitles.length > 0) {
    lines.push('- Missing tests:');
    for (const title of input.report.integrity.missingTitles) lines.push(`  - ${title}`);
  }
  lines.push('');
  lines.push('## Unverified / caveats');
  for (const item of input.report.unverified) lines.push(`- ${item}`);
  lines.push('');
  lines.push('## Human review');
  lines.push('- Review the diff and the evidence before merge.');
  lines.push('- Inifore does not merge or deploy automatically.');
  return { title, body: lines.join('\n'), branch };
}
