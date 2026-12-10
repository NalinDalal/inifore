import type { Finding, SourceFile } from '../types.ts';
import { matchPackage } from '../providers.ts';
import { makeFinding } from './shared.ts';

interface DependencyEntry {
  name: string;
  line: number;
}

/**
 * SDK consumption: provider packages declared in a manifest, plus every
 * import site of those packages.
 */
export function detectSdk(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const watched = new Set<string>();

  for (const file of files) {
    if (!file.path.endsWith('package.json')) continue;
    for (const entry of readDependencies(file)) {
      const meta = matchPackage(entry.name);
      if (!meta) continue;
      watched.add(entry.name);
      out.push(makeFinding('sdk', file, entry.line, entry.name, {
        target: entry.name,
        detail: 'provider SDK dependency',
        provider: meta.name,
      }));
    }
  }

  if (watched.size === 0) return out;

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
      out.push({ name, line: lineOfKey(file.lines, name) });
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
