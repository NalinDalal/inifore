import type { Finding, Inventory, Pattern } from './types.ts';

const PATTERN_LABELS: Record<Pattern, string> = {
  'direct-http': 'Direct HTTP',
  'sdk': 'SDK',
  'generated-client': 'Generated client',
  'graphql': 'GraphQL',
  'rpc': 'RPC / gRPC',
  'webhook': 'Webhook',
  'streaming': 'Streaming',
  'env-var': 'Env var',
  'spec-file': 'Spec file',
  'route': 'API route',
};

export function toMarkdown(inventory: Inventory): string {
  const lines: string[] = [];

  lines.push('# API inventory');
  lines.push('');
  lines.push(`- Repo: \`${inventory.repo}\``);
  lines.push(`- Scanned: ${inventory.scannedAt}`);
  lines.push(`- Files scanned: ${inventory.filesScanned}`);
  lines.push(`- State: ${describeState(inventory)}`);
  lines.push('');

  lines.push('## Findings by pattern');
  lines.push('');
  lines.push('| Pattern | Count |');
  lines.push('| --- | --- |');
  for (const [pattern, count] of Object.entries(inventory.counts).sort()) {
    lines.push(`| ${PATTERN_LABELS[pattern as Pattern] ?? pattern} | ${count} |`);
  }
  lines.push('');

  lines.push('## Providers');
  lines.push('');
  if (inventory.providers.length === 0) {
    lines.push('No provider could be attributed from the code.');
    lines.push('');
  } else {
    lines.push('| Provider | Findings | Patterns | Changelog |');
    lines.push('| --- | --- | --- | --- |');
    for (const provider of inventory.providers) {
      const patterns = provider.patterns
        .map((pattern) => PATTERN_LABELS[pattern])
        .join(', ');
      const kind = provider.recognized ? '' : ' (unrecognized)';
      lines.push(
        `| ${provider.name}${kind} | ${provider.findings.length} | ${patterns} | ${provider.changelog ?? 'unknown'} |`,
      );
    }
    lines.push('');
    for (const provider of inventory.providers) {
      const kind = provider.recognized ? 'Provider' : 'Unrecognized provider (no mapping; add a source to track)';
      lines.push(`### ${provider.name} — ${kind}`);
      lines.push('');
      lines.push(...findingTable(provider.findings));
      lines.push('');
    }
  }

  const grouped = new Set(inventory.providers.flatMap((provider) => provider.findings));
  const loose = inventory.findings.filter((finding) => !finding.provider && !grouped.has(finding));
  lines.push('## Unattributed findings');
  lines.push('');
  lines.push(...findingTable(loose));

  return `${lines.join('\n')}\n`;
}

export function toConsole(inventory: Inventory): string {
  const out: string[] = [];
  out.push(`${inventory.repo} — ${inventory.filesScanned} files scanned`);
  out.push(describeState(inventory));
  out.push('');

  const total = inventory.findings.length;
  out.push(`total findings: ${total}`);
  for (const [pattern, count] of Object.entries(inventory.counts).sort()) {
    out.push(`  ${(PATTERN_LABELS[pattern as Pattern] ?? pattern).padEnd(18)} ${count}`);
  }

  if (inventory.providers.length > 0) {
    out.push('');
    out.push('providers:');
    for (const provider of inventory.providers) {
      const kind = provider.recognized ? '' : ' (unrecognized)';
      out.push(`  ${`${provider.name}${kind}`.padEnd(16)} ${provider.findings.length} findings`);
    }
  }

  return out.join('\n');
}

function describeState(inventory: Inventory): string {
  const { state } = inventory;
  if (!state.head) return 'not a git repository';
  const branch = state.branch ?? '(detached)';
  const dirty = state.dirty ? 'dirty' : 'clean';
  return `${branch} @ ${state.head.slice(0, 8)} (${dirty})`;
}

function findingTable(findings: readonly Finding[]): string[] {
  const rows = findings.slice(0, 200).map(
    (finding) =>
      `| \`${finding.file}:${finding.line}\` | ${PATTERN_LABELS[finding.pattern]} | ${escape(finding.target ?? finding.detail)} | ${escape(finding.snippet)} |`,
  );
  const header = [
    '| Location | Pattern | Target | Source |',
    '| --- | --- | --- | --- |',
    ...rows,
  ];
  if (findings.length > rows.length) {
    header.push('', `_…and ${findings.length - rows.length} more._`);
  }
  return header;
}

function escape(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ');
}
