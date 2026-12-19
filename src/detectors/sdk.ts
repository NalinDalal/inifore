import type { Finding, SourceFile } from '../types.ts';
import { matchPackage } from '../providers.ts';
import { makeFinding } from './shared.ts';

interface DependencyEntry {
  name: string;
  line: number;
  raw: string;
  manifest: string;
}

const API_PACKAGE_HINT = /(?:^|[-_/@])(sdk|api|client|graphql|grpc|rpc|rest|webhook|webhooks|auth|payments?)(?:$|[-_/@])/i;

/**
 * SDK consumption: provider packages declared in a manifest, plus every
 * import site of those packages. Third-party packages that look like API
 * clients but have no provider mapping are reported as unrecognized rather
 * than ignored; ordinary libraries are left out to keep the scan signal.
 */
export function detectSdk(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const watched = new Set<string>();
  const unknown = new Map<string, DependencyEntry>();

  for (const file of files) {
    if (!file.path.endsWith('package.json')) continue;
    for (const entry of readDependencies(file)) {
      const meta = matchPackage(entry.name);
      if (!meta) {
        if (API_PACKAGE_HINT.test(entry.name) && !unknown.has(entry.name)) {
          unknown.set(entry.name, entry);
        }
        continue;
      }
      watched.add(entry.name);
      out.push(makeFinding('sdk', file, entry.line, entry.name, {
        target: entry.name,
        detail: 'provider SDK dependency',
        provider: meta.name,
      }));
    }
  }

  if (watched.size === 0 && unknown.size === 0) return out;

  for (const file of files) {
    if (file.path.endsWith('package.json')) continue;
    file.lines.forEach((line, i) => {
      for (const name of watched) {
        if (!importsPackage(line, name)) continue;
        out.push(makeFinding('sdk', file, i + 1, line, {
          target: name,
          detail: 'SDK import site',
          provider: matchPackage(name)?.name ?? null,
        }));
      }
      for (const [name, entry] of [...unknown]) {
        if (!importsPackage(line, name)) continue;
        // First import proves the unrecognized package is actually consumed;
        // record the manifest finding once, then each import site.
        unknown.delete(name);
        out.push(makeFinding('sdk', { path: entry.manifest }, entry.line, entry.raw, {
          target: name,
          detail: 'unrecognized API/SDK dependency (no provider mapping)',
          provider: null,
        }));
        out.push(makeFinding('sdk', file, i + 1, line, {
          target: name,
          detail: 'unrecognized API/SDK import (no provider mapping)',
          provider: null,
        }));
      }
    });
  }

  return out;
}

function readDependencies(file: SourceFile): DependencyEntry[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(file.content);
  } catch {
    return [];
  }
  if (!isRecord(manifest)) return [];

  const out: DependencyEntry[] = [];
  const sections = ['dependencies', 'devDependencies', 'peerDependencies'];
  for (const section of sections) {
    const deps = manifest[section];
    if (!isRecord(deps)) continue;
    for (const name of Object.keys(deps)) {
      const line = lineOfKey(file.lines, name);
      out.push({ name, line, raw: file.lines[line - 1] ?? name, manifest: file.path });
    }
  }
  return out;
}

function lineOfKey(lines: readonly string[], name: string): number {
  const index = lines.findIndex((line) => line.includes(`"${name}"`));
  return index < 0 ? 1 : index + 1;
}

function importsPackage(line: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `(from|import|require\\(|import\\()\\s*['"]${escaped}['"]|from\\s*['"]${escaped}/`,
  );
  return re.test(line);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
