import type { Contract } from '../contract/types.ts';
import { allResponseShapes, parseSpec } from '../observer/specDiff.ts';
import { matchText } from '../providers.ts';

export interface AuditFinding {
  file: string;
  line: number;
  field: string;
  provider: string | null;
  source: string;
  confidence: 'likely' | 'uncertain';
  detail: string;
}

export interface AuditReport {
  findings: AuditFinding[];
  checkedContracts: number;
  checkedFields: number;
  sourcesUsed: string[];
}

function providerOfSource(sourceId: string): string | null {
  const named = matchText(sourceId);
  if (named) return named;
  if (/^[a-z]+:\/\//i.test(sourceId)) return null;
  const [head] = sourceId.split(':');
  return head && !head.includes('.') ? head : null;
}

function normalize(path: string): string {
  return path.replace(/\[\d+\]/g, '[]');
}

function findShape(
  shapes: Readonly<Record<string, { type: string }>>,
  path: string,
): { key: string; type: string } | null {
  const n = normalize(path);
  for (const [key, value] of Object.entries(shapes)) {
    if (key === n || key.endsWith(`.${n}`)) return { key, type: value.type };
  }
  return null;
}

function hasChildRead(contract: Contract, fieldPath: string): boolean {
  return contract.fields.some((field) => field.path.startsWith(`${fieldPath}.`) || field.path.startsWith(`${fieldPath}[`));
}

/**
 * Audits existing code contracts against current spec bodies.
 * Catches pre-existing incompatibilities (stale code) without a baseline diff.
 * Conservative: flags only when a provider-matched spec is parseable and evidence is structural.
 */
export function auditContracts(
  contracts: readonly Contract[],
  bodiesBySource: Readonly<Record<string, string>>,
): AuditReport {
  const findings: AuditFinding[] = [];
  const seen = new Set<string>();
  const specSources = Object.entries(bodiesBySource).flatMap(([source, body]) => {
    const doc = parseSpec(body);
    if (!doc) return [];
    return [{ source, body, provider: providerOfSource(source), doc }];
  });

  const sourcesUsed = specSources.map((entry) => entry.source);
  let checkedFields = 0;

  for (const contract of contracts) {
    for (const field of contract.fields) {
      checkedFields += 1;
      const key = `${contract.file}:${field.line}:${field.path}:${contract.provider ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let candidates = specSources.filter((entry) => contract.provider && entry.provider === contract.provider);
      let inferred = false;
      if (candidates.length === 0 && contract.provider && specSources.length === 1) {
        candidates = specSources;
        inferred = true;
      }
      if (candidates.length === 0) continue;

      // Look up field in each candidate spec.
      let matched = false;
      let objectMismatch: { source: string; type: string } | null = null;
      for (const entry of candidates) {
        const shapes = allResponseShapes(entry.doc);
        const shape = findShape(shapes, field.path);
        if (!shape) continue;
        matched = true;
        // If spec says object but code reads it as a terminal value, that's a likely shape mismatch.
        if (shape.type === 'object' && !hasChildRead(contract, field.path)) {
          objectMismatch = { source: entry.source, type: shape.type };
          break;
        }
        // Found as compatible terminal/scalar or has child reads; accept.
        objectMismatch = null;
        break;
      }

      if (!matched) {
        const source = candidates[0].source;
        findings.push({
          file: contract.file,
          line: field.line,
          field: field.path,
          provider: contract.provider,
          source,
          confidence: 'uncertain',
          detail: `code reads .${field.path} but no matching field was found in current spec ${source} (could be unmodeled/renamed/removed)${inferred ? '; provider inferred from single spec source' : ''}`,
        });
        continue;
      }

      if (objectMismatch) {
        findings.push({
          file: contract.file,
          line: field.line,
          field: field.path,
          provider: contract.provider,
          source: objectMismatch.source,
          confidence: 'likely',
          detail: `code reads .${field.path} as a terminal value, but current spec ${objectMismatch.source} types it as ${objectMismatch.type} (possible pre-existing shape incompatibility)${inferred ? '; provider inferred from single spec source' : ''}`,
        });
      }
    }
  }

  return { findings, checkedContracts: contracts.length, checkedFields, sourcesUsed };
}

export function formatAuditReport(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`AUDIT — ${report.findings.length} finding(s)`);
  lines.push(`checked contracts: ${report.checkedContracts}, fields: ${report.checkedFields}`);
  lines.push(`spec sources: ${report.sourcesUsed.length}`);
  for (const source of report.sourcesUsed) lines.push(`  - ${source}`);
  for (const finding of report.findings) {
    lines.push(`${finding.confidence.toUpperCase()} ${finding.file}:${finding.line} reads .${finding.field} (${finding.provider ?? 'unknown'})`);
    lines.push(`  ${finding.detail}`);
  }
  if (report.findings.length === 0) lines.push('no pre-existing incompatibilities detected (within spec coverage)');
  lines.push('note: static audit is conservative; absence from spec may be uncertain, and runtime/type expectations may not be fully captured.');
  return lines.join('\n');
}
