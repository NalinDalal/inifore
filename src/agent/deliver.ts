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
  summary?: string | null;
  drift?: { kind: string; category: string; path: string; before: string | null; after: string | null; detail: string }[];
  impacts?: string[];
}): PrPackage {
  const firstFile = input.report.changedFiles.find((file) => !file.startsWith('.driftlock/')) ?? 'api-drift';
  const branch = `driftlock/${slug(firstFile)}-${Date.now().toString(36)}`;
  const title = `fix: remediate API drift (${slug(firstFile)})`;
  const changed = input.report.changedFiles.filter((file) => !file.startsWith('.driftlock/'));
  const lines: string[] = [];
  lines.push('## What changed upstream');
  lines.push('');
  lines.push(`- Source: \`${input.sourceId ?? 'unknown'}\``);
  lines.push(`- Detection: ${input.summary ?? 'API drift detected'}`);
  lines.push('');
  const drift = input.drift ?? [];
  if (drift.length > 0) {
    lines.push('### Changes (before → after)', '');
    for (const d of drift.slice(0, 30)) {
      lines.push(`- **${d.kind}** [${d.category}] \`${d.path}\`: ${d.before ?? '(none)'} → ${d.after ?? '(none)'}${d.detail ? ` — ${d.detail}` : ''}`);
    }
    lines.push('');
  }
  lines.push('## How it affects you');
  lines.push('');
  const impacts = input.impacts ?? [];
  if (impacts.length > 0) for (const i of impacts.slice(0, 30)) lines.push(`- ${i}`);
  else for (const file of changed) lines.push(`- Affected/changed file: \`${file}\``);
  lines.push('');
  lines.push('## What this patch does');
  lines.push('');
  lines.push(`- Updates ${changed.length} file(s) to match the changed contract.`);
  for (const file of changed) lines.push(`- Changed: \`${file}\``);
  if (input.report.integrity.addedTitles.length > 0) lines.push(`- Regression tests added: ${input.report.integrity.addedTitles.map((t) => `\`${t}\``).join(', ')}`);
  lines.push('');
  lines.push('## Verification (run by DriftLock, not the agent)');
  lines.push('');
  lines.push(`- Base: \`${input.base}\``);
  lines.push(`- Proven: ${input.report.proven ? 'yes' : 'no'}`);
  lines.push(`- Rounds: ${input.report.rounds.length}`);
  if (input.report.proof) {
    for (const gate of input.report.proof.gates) lines.push(`- ${gate.passed ? 'PASS' : 'FAIL'} **${gate.name}**: ${gate.detail}`);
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
