// Repository confinement + permission policy, checked before any tool runs
// (OpenCode permission.assert equivalent). All paths resolve inside the
// realpath of the repo; writes to .git are always denied and writes to
// .driftlock are denied (harness-owned artifacts).

import { realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { ToolError } from './types.ts';
import type { ResolvedPolicy, ToolPolicy } from './types.ts';

export const DEFAULT_MAX_READ_BYTES = 512 * 1024;
export const DEFAULT_MAX_SEARCH_RESULTS = 200;
export const DEFAULT_MAX_OUTPUT_CHARS = 32_000;

export async function resolvePolicy(repo: string, policy?: ToolPolicy): Promise<ResolvedPolicy> {
  let repoReal: string;
  try {
    repoReal = await realpath(repo);
  } catch {
    throw new ToolError('policy', `repository directory not accessible: ${repo}`);
  }
  const allowed = policy?.allowedWritePaths ?? null;
  return {
    repoReal,
    allowWrites: policy?.allowWrites !== false,
    allowedWritePaths: allowed === null ? null : allowed.map(normalizeRel),
    maxReadBytes: policy?.maxReadBytes ?? DEFAULT_MAX_READ_BYTES,
    maxSearchResults: policy?.maxSearchResults ?? DEFAULT_MAX_SEARCH_RESULTS,
    maxOutputChars: policy?.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
  };
}

export function normalizeRel(p: string): string {
  let out = p.replace(/\\/g, '/');
  while (out.startsWith('./')) out = out.slice(2);
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

export interface ConfinedPath {
  abs: string;
  /** Repo-relative path with '/' separators ('' for the repo root itself). */
  rel: string;
}

async function assertInside(repoReal: string, abs: string, shown: string): Promise<void> {
  // Resolve symlinks on the deepest existing ancestor so a symlinked path
  // cannot escape the repo.
  let probe = abs;
  for (;;) {
    try {
      const real = await realpath(probe);
      const rel = relative(repoReal, real).split(sep).join('/');
      if (rel === '..' || rel.startsWith('../')) {
        throw new ToolError('policy', `path escapes repository: ${shown}`);
      }
      return;
    } catch (error) {
      if (error instanceof ToolError) throw error;
      const parent = join(probe, '..');
      if (parent === probe) throw new ToolError('policy', `path escapes repository: ${shown}`);
      probe = parent;
    }
  }
}

export async function confinePath(
  repoReal: string,
  inputPath: string,
  opts: { write: boolean },
): Promise<ConfinedPath> {
  if (inputPath.includes('\0')) {
    throw new ToolError('policy', 'path contains NUL byte');
  }
  const abs = join(repoReal, inputPath);
  await assertInside(repoReal, abs, inputPath);
  const rel = relative(repoReal, abs).split(sep).join('/');
  if (rel === '..' || rel.startsWith('../')) {
    throw new ToolError('policy', `path escapes repository: ${inputPath}`);
  }
  const first = rel.split('/')[0] ?? '';
  if (first === '.git') {
    throw new ToolError('policy', `refusing to access .git path: ${inputPath}`);
  }
  if (opts.write && first === '.driftlock') {
    throw new ToolError('policy', `refusing to write harness-owned path: ${inputPath}`);
  }
  return { abs, rel };
}

export function assertWriteAllowed(policy: ResolvedPolicy, rel: string, shown: string): void {
  if (!policy.allowWrites) {
    throw new ToolError('policy', 'writes are disabled by tool policy');
  }
  if (rel === '') {
    throw new ToolError('policy', 'cannot write the repository root as a file');
  }
  const allowed = policy.allowedWritePaths;
  if (allowed !== null) {
    const ok = allowed.some((entry) => rel === entry || rel.startsWith(`${entry}/`));
    if (!ok) {
      throw new ToolError('policy', `write outside allowed paths (${allowed.join(', ')}): ${shown}`);
    }
  }
}
