import type { ProviderUsage } from '../types.ts';
import type { WatchSource } from './types.ts';

/**
 * Watch list built from a scan: every provider with a known spec or
 * changelog URL gets one source. A watch file can add more.
 */
export function sourcesFromProviders(
  providers: readonly ProviderUsage[],
): WatchSource[] {
  const out: WatchSource[] = [];
  for (const provider of providers) {
    out.push(...sourcesFor(provider));
  }
  return out;
}

function sourcesFor(provider: ProviderUsage): WatchSource[] {
  const out: WatchSource[] = [];
  if (provider.spec) {
    out.push({ id: `${provider.name}:spec`, url: provider.spec, kind: 'spec' });
  }
  if (provider.changelog) {
    out.push({
      id: `${provider.name}:changelog`,
      url: provider.changelog,
      kind: 'changelog',
    });
  }
  return out;
}

/** Reads `.driftlock/watch.json`, an explicit list of URLs to poll. */
export function parseWatchFile(text: string | null): WatchSource[] {
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: WatchSource[] = [];
  for (const entry of parsed) {
    if (typeof entry === 'string') {
      out.push(inferSource(entry));
      continue;
    }
    if (!isRecord(entry) || typeof entry.url !== 'string') continue;
    const id = typeof entry.id === 'string' ? entry.id : entry.url;
    const kind = isSourceKind(entry.kind)
      ? entry.kind
      : inferSource(entry.url).kind;
    out.push({ id, url: entry.url, kind });
  }
  return out;
}

/** Removes duplicate sources by id, first occurrence wins. */
export function dedupeSources(sources: readonly WatchSource[]): WatchSource[] {
  const seen = new Set<string>();
  const out: WatchSource[] = [];
  for (const source of sources) {
    if (seen.has(source.id)) continue;
    seen.add(source.id);
    out.push(source);
  }
  return out;
}

/** Guesses whether a URL points at a machine readable spec or prose. */
export function inferSource(url: string): WatchSource {
  const lower = url.toLowerCase();
  const kind = inferKind(lower);
  return { id: url, url, kind };
}

function inferKind(lower: string): WatchSource['kind'] {
  if (lower.includes('/releases') || lower.includes('github.com/repos/')) return 'release';
  if (lower.includes('openapi') || lower.includes('swagger') || lower.endsWith('.json')) return 'spec';
  if (lower.includes('changelog') || lower.includes('release-notes')) return 'changelog';
  if (lower.includes('/docs') || lower.includes('documentation')) return 'docs';
  return 'changelog';
}

function isSourceKind(value: unknown): value is WatchSource['kind'] {
  return value === 'spec' || value === 'changelog' || value === 'docs' || value === 'release';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
