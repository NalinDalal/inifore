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
const MANIFEST_NAMES = new Set([
  'package.json', 'composer.json', 'go.mod', 'gemfile', 'pyproject.toml',
  'pom.xml', 'cargo.toml', 'build.gradle', 'build.gradle.kts',
]);

function isManifest(path: string): boolean {
  const base = (path.split('/').pop() ?? path).toLowerCase();
  return MANIFEST_NAMES.has(base)
    || (base.startsWith('requirements') && base.endsWith('.txt'))
    || base.endsWith('.csproj');
}

function importsName(line: string, name: string): boolean {
  if (importsPackage(line, name)) return true;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])(${escaped})([^A-Za-z0-9_]|$)`).test(line)
    && /\b(import|from|require|use|include|using|package)\b/.test(line);
}

export function detectSdk(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const watched = new Set<string>();
  const unknown = new Map<string, DependencyEntry>();

  for (const file of files) {
    if (!isManifest(file.path)) continue;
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
    if (isManifest(file.path)) continue;
    file.lines.forEach((line, i) => {
      for (const name of watched) {
        if (!importsName(line, name)) continue;
        out.push(makeFinding('sdk', file, i + 1, line, {
          target: name,
          detail: 'SDK import site',
          provider: matchPackage(name)?.name ?? null,
        }));
      }
      for (const [name, entry] of [...unknown]) {
        if (!importsName(line, name)) continue;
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

  // Remaining unknown API-ish deps that were never seen imported: still
  // surface them from manifest so they aren't silently dropped.
  for (const [name, entry] of unknown) {
    out.push(makeFinding('sdk', { path: entry.manifest }, entry.line, entry.raw, {
      target: name,
      detail: 'unrecognized API/SDK dependency (no provider mapping, no import evidence)',
      provider: null,
      confidence: 'probable',
    }));
  }

  return out;
}

function readDependencies(file: SourceFile): DependencyEntry[] {
  const lower = file.path.toLowerCase();
  const base = lower.split('/').pop() ?? lower;

  if (base === 'package.json' || base === 'composer.json') {
    let manifest: unknown;
    try { manifest = JSON.parse(file.content); } catch { return []; }
    if (!isRecord(manifest)) return [];
    const out: DependencyEntry[] = [];
    const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'require', 'require-dev'];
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

  if (base.startsWith('requirements') && base.endsWith('.txt')) {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/^\s*([A-Za-z0-9_.\-]+)\s*(?:[=<>!~]|$)/);
      if (!m || raw.trim().startsWith('#') || raw.trim().startsWith('-')) return [];
      return [{ name: m[1], line: i + 1, raw, manifest: file.path }];
    });
  }

  if (base === 'go.mod') {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/^\s*(?:require\s+)?([A-Za-z0-9_.\-\/]+)\s+v\d/);
      if (!m) return [];
      return [{ name: m[1], line: i + 1, raw, manifest: file.path }];
    });
  }

  if (base === 'gemfile') {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/^\s*gem\s+['"]([^'"]+)['"]/);
      return m ? [{ name: m[1], line: i + 1, raw, manifest: file.path }] : [];
    });
  }

  if (base === 'pyproject.toml') {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/^\s*([A-Za-z0-9_.\-]+)\s*=\s*["'{]/) ?? raw.match(/["']([A-Za-z0-9_.\-]+)(?:\[.*\])?(?:[=<>!~]|["'])/);
      if (!m) return [];
      const name = m[1];
      if (['name', 'version', 'description', 'python', 'requires-python'].includes(name.toLowerCase())) return [];
      return [{ name, line: i + 1, raw, manifest: file.path }];
    });
  }

  if (base === 'pom.xml') {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/<artifactId>\s*([^<]+)\s*<\/artifactId>/);
      return m ? [{ name: m[1].trim(), line: i + 1, raw, manifest: file.path }] : [];
    });
  }

  if (base.endsWith('.gradle') || base.endsWith('.gradle.kts')) {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/['"]([^'":\s]+:[^'":\s]+)(?::[^'"]+)?['"]/);
      if (!m) return [];
      const name = m[1].split(':').slice(-1)[0] ?? m[1];
      return [{ name, line: i + 1, raw, manifest: file.path }];
    });
  }

  if (base === 'cargo.toml') {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/^\s*([A-Za-z0-9_.\-]+)\s*=\s*(?:["'{])/);
      if (!m) return [];
      const name = m[1];
      if (['name', 'version', 'edition', 'description'].includes(name.toLowerCase())) return [];
      return [{ name, line: i + 1, raw, manifest: file.path }];
    });
  }

  if (base.endsWith('.csproj')) {
    return file.lines.flatMap((raw, i) => {
      const m = raw.match(/PackageReference\s+Include="([^"]+)"/);
      return m ? [{ name: m[1], line: i + 1, raw, manifest: file.path }] : [];
    });
  }

  return [];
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
