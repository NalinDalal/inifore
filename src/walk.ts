import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { ScanOptions, SourceFile } from './types.ts';

const DEFAULT_SKIP = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
  '.driftlock',
]);

const SKIP_FILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'cargo.lock',
  'poetry.lock',
  'composer.lock',
  'gemfile.lock',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.php', '.cs', '.swift',
  '.dart', '.graphql', '.gql', '.proto', '.json', '.yaml', '.yml', '.toml',
  '.env', '.md', '.tf', '.sh', '.xml', '.properties', '.conf', '.ini', '.cfg',
  '.gradle', '.sql', '.hcl',
]);

const SPECIAL_TEXT_FILES = new Set([
  'dockerfile', 'makefile', 'gemfile', 'rakefile', 'procfile',
  'requirements.txt', 'pipfile', 'pipfile.lock', 'go.mod', 'go.sum',
  'cargo.toml', 'cargo.lock', 'composer.json', 'composer.lock',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle',
]);

const DEFAULT_MAX_BYTES = 512 * 1024;

function isTextFile(path: string): boolean {
  const name = path.split(sep).pop() ?? path;
  const lower = name.toLowerCase();
  if (SKIP_FILES.has(lower) || SKIP_FILES.has(name)) return false;
  if (name === '.env' || name.startsWith('.env.')) return true;
  if (SPECIAL_TEXT_FILES.has(lower)) return true;
  if (name.endsWith('.min.js') || name.endsWith('.map')) return false;
  if (name.endsWith('.csproj') || name.endsWith('.fsproj') || name.endsWith('.vbproj')) return true;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return TEXT_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

/**
 * Collects readable source files under `root`, skipping dependency and
 * build directories. Symlinks are not followed.
 */
export async function walk(
  root: string,
  options: ScanOptions = {},
): Promise<SourceFile[]> {
  const skip = new Set([...DEFAULT_SKIP, ...(options.skip ?? [])]);
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_BYTES;
  const out: SourceFile[] = [];

  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env' && !entry.name.startsWith('.env.')) continue;
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue;
        await visit(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !isTextFile(entry.name)) continue;
      const full = join(dir, entry.name);
      const info = await stat(full);
      if (info.size > maxBytes) continue;
      const content = await readFile(full, 'utf8');
      if (content.includes('\u0000')) continue;
      out.push({
        path: relative(root, full),
        content,
        lines: content.split('\n'),
      });
    }
  }

  await visit(root);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}
