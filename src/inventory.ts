import { createHash } from 'node:crypto';
import type { Confidence, Finding, Inventory, NormalizedIntegration, Pattern } from './types.ts';

function rank(confidence: Confidence): number {
  if (confidence === 'definite') return 3;
  if (confidence === 'probable') return 2;
  return 1;
}

function maxConfidence(values: readonly Confidence[]): Confidence {
  let best: Confidence = 'unresolved';
  for (const v of values) if (rank(v) > rank(best)) best = v;
  return best;
}

function hostOf(target: string | null): string | null {
  if (!target) return null;
  try { return new URL(target).hostname.toLowerCase(); } catch { return null; }
}

function parseMethodPath(target: string | null): { method: string | null; path: string | null } {
  if (!target) return { method: null, path: null };
  const m = target.match(/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|ANY|ALL)\s+(.+)$/);
  if (m) return { method: m[1], path: m[2] };
  try {
    const u = new URL(target);
    return { method: null, path: `${u.pathname}${u.search}` || '/' };
  } catch {
    return { method: null, path: target.startsWith('/') ? target : null };
  }
}

function normalizeTarget(target: string | null): string | null {
  if (!target) return null;
  const mp = parseMethodPath(target);
  if (mp.method && mp.path) return `${mp.method} ${mp.path.replace(/\/+$/, '') || '/'}`;
  try {
    const u = new URL(target);
    const path = (u.pathname.replace(/\/+$/, '') || '/');
    return `${u.protocol}//${u.hostname.toLowerCase()}${path}`;
  } catch {
    return target.trim();
  }
}

function providerKey(finding: Finding): { provider: string; recognized: boolean } {
  if (finding.provider) return { provider: finding.provider, recognized: true };
  const host = hostOf(finding.target);
  if (host) return { provider: host, recognized: false };
  if (finding.target) return { provider: finding.target, recognized: false };
  return { provider: 'unresolved', recognized: false };
}

function integrationType(pattern: Pattern): Pattern {
  return pattern;
}

function unresolvedReason(finding: Finding): string | null {
  if (finding.confidence !== 'unresolved') return null;
  if (!finding.target) return 'dynamic_or_unresolved_target';
  return 'unresolved_reference';
}

function confidenceReason(findings: readonly Finding[]): string {
  if (findings.some((f) => f.confidence === 'definite')) return 'direct code/config evidence';
  if (findings.some((f) => f.confidence === 'probable')) return 'probable signal (config/name/manifest) without full call-site proof';
  return 'dynamic or unresolved reference; manual review required';
}

function packageName(finding: Finding): string | null {
  if (finding.pattern !== 'sdk') return null;
  return finding.target;
}

function stableId(parts: readonly string[]): string {
  const hash = createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 12);
  const slug = parts[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'integration';
  return `${slug}-${hash}`;
}

export function normalizeIntegrations(findings: readonly Finding[]): NormalizedIntegration[] {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const p = providerKey(f);
    const norm = normalizeTarget(f.target);
    const key = [p.provider.toLowerCase(), integrationType(f.pattern), f.direction, norm ?? '(unknown)'].join('::');
    const arr = groups.get(key) ?? [];
    arr.push(f);
    groups.set(key, arr);
  }

  const out: NormalizedIntegration[] = [];
  for (const [key, group] of groups) {
    const first = group[0];
    const p = providerKey(first);
    const normTarget = normalizeTarget(first.target);
    const { method, path } = parseMethodPath(first.target);
    const host = hostOf(first.target);
    const conf = maxConfidence(group.map((f) => f.confidence));
    const unresolved = group.map(unresolvedReason).find((v): v is string => Boolean(v)) ?? null;
    const evidence = group
      .map((f) => ({ file: f.file, line: f.line, pattern: f.pattern, detail: f.detail, snippet: f.snippet, confidence: f.confidence }))
      .sort((a, b) => (a.file + a.line).localeCompare(b.file + b.line));
    out.push({
      id: stableId([p.provider, first.pattern, first.direction, normTarget ?? '(unknown)']),
      provider: p.provider,
      recognized: p.recognized,
      host,
      type: integrationType(first.pattern),
      direction: first.direction,
      target: first.target ?? null,
      method,
      path,
      packageName: packageName(first),
      version: null,
      confidence: conf,
      confidenceReason: confidenceReason(group),
      unresolvedReason: conf === 'unresolved' ? (unresolved ?? 'unresolved_reference') : null,
      evidence,
    });
  }

  return out.sort((a, b) => `${a.provider}|${a.type}|${a.target ?? ''}`.localeCompare(`${b.provider}|${b.type}|${b.target ?? ''}`));
}

export function attachIntegrations(inventory: Inventory): Inventory & { integrations: NormalizedIntegration[] } {
  return { ...inventory, integrations: normalizeIntegrations(inventory.findings) };
}
