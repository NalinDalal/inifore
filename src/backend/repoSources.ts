/**
 * Repo-declared provider sources.
 *
 * A team should not have to paste spec URLs into a dashboard: the repository
 * can say which contracts it depends on, in the same place the code lives.
 * `.driftlockrc.json` is read from the workspace on sync and only fills an
 * empty source list, so the UI stays the override, not the required step.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DeclaredSource {
  provider: string;
  kind: 'spec' | 'changelog' | 'docs' | 'release';
  label: string;
  url: string;
}

export const REPO_CONFIG_FILE = '.driftlockrc.json';

const KINDS = new Set(['spec', 'changelog', 'docs', 'release']);

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function httpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Parses the file strictly: an invalid entry is dropped rather than guessed at,
 * because a bad URL would silently produce an empty baseline.
 */
export function parseRepoConfig(text: string): DeclaredSource[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const raw = Reflect.get(parsed, 'sources');
  if (!Array.isArray(raw)) return [];

  const out: DeclaredSource[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const provider = asString(Reflect.get(entry, 'provider'));
    const url = asString(Reflect.get(entry, 'url'));
    if (provider === null || url === null || !httpUrl(url)) continue;
    if (seen.has(url)) continue;
    const kindRaw = asString(Reflect.get(entry, 'kind')) ?? 'spec';
    const kind = KINDS.has(kindRaw) ? (kindRaw as DeclaredSource['kind']) : 'spec';
    const label = asString(Reflect.get(entry, 'label')) ?? `${provider} ${kind}`;
    seen.add(url);
    out.push({ provider, kind, label, url });
  }
  return out.slice(0, 20);
}

export async function readRepoConfig(workspace: string): Promise<DeclaredSource[]> {
  try {
    return parseRepoConfig(await readFile(join(workspace, REPO_CONFIG_FILE), 'utf8'));
  } catch {
    return [];
  }
}
