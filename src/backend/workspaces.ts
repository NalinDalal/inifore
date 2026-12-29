import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import type { Database, RepoRow } from './db.ts';
import type { WebConfig } from './config.ts';
import { mintInstallationToken } from './github.ts';

interface TokenCacheEntry {
  token: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, TokenCacheEntry>();

export async function installationToken(db: Database, config: WebConfig, installationRowId: string): Promise<string> {
  const row = db.prepare('SELECT * FROM installations WHERE id = ?').get(installationRowId);
  if (!row) throw new Error('GitHub installation not found');
  const installationId = Number(row.installation_id);
  const cacheKey = String(installationId);
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - 60_000 > Date.now()) return cached.token;
  if (!config.github.appId || !config.github.privateKey) throw new Error('GitHub App is not configured');
  const minted = await mintInstallationToken({
    appId: config.github.appId,
    privateKey: config.github.privateKey,
    installationId,
  });
  const expiresAtMs = Date.parse(minted.expiresAt);
  tokenCache.set(cacheKey, {
    token: minted.token,
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : Date.now() + 50 * 60 * 1000,
  });
  return minted.token;
}

function run(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    child.on('error', (error) => reject(new Error(`${command} failed to start: ${error.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolvePromise(out);
      else reject(new Error(`${command} ${args[0] ?? ''} exited ${code}: ${err.trim().slice(0, 600)}`));
    });
  });
}

function askpassScript(config: WebConfig): string {
  const path = join(config.dataDir, 'git-askpass.sh');
  mkdirSync(config.dataDir, { recursive: true });
  if (!existsSync(path)) {
    writeFileSync(path, [
      '#!/bin/sh',
      'case "$1" in',
      '  *Username*) printf "%s\\n" "$INIFORE_GIT_USERNAME" ;;',
      '  *) printf "%s\\n" "$INIFORE_GIT_TOKEN" ;;',
      'esac',
      '',
    ].join('\n'), { mode: 0o700 });
    chmodSync(path, 0o700);
  }
  return path;
}

function gitEnv(config: WebConfig, token: string | null): NodeJS.ProcessEnv {
  if (!token) return { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: askpassScript(config),
    INIFORE_GIT_USERNAME: 'x-access-token',
    INIFORE_GIT_TOKEN: token,
  };
}

async function cloneRepo(config: WebConfig, repo: RepoRow, token: string): Promise<string> {
  const workspace = join(config.dataDir, 'workspaces', repo.id);
  if (existsSync(join(workspace, '.git'))) return workspace;
  mkdirSync(join(config.dataDir, 'workspaces'), { recursive: true });
  await run('git', [
    'clone',
    '--no-tags',
    '--single-branch',
    '--branch',
    repo.default_branch ?? 'main',
    `https://github.com/${repo.owner}/${repo.name}.git`,
    workspace,
  ], { env: gitEnv(config, token) });
  return workspace;
}

async function refreshRepo(config: WebConfig, repo: RepoRow, token: string, workspace: string): Promise<void> {
  const branch = repo.default_branch ?? 'main';
  await run('git', ['fetch', '--prune', 'origin', branch], { cwd: workspace, env: gitEnv(config, token) });
  await run('git', ['checkout', '-B', branch, `origin/${branch}`], { cwd: workspace, env: gitEnv(config, token) });
  await run('git', ['reset', '--hard', `origin/${branch}`], { cwd: workspace, env: gitEnv(config, token) });
  await run('git', ['clean', '-fd', '--', '.', ':!.driftlock'], { cwd: workspace, env: gitEnv(config, token) }).catch(() => '');
}

/**
 * Local repos are used as-is. GitHub repos are cloned into a server-owned
 * workspace so the engine can run git-based proof gates without touching the
 * customer's machine.
 */
export async function ensureWorkspace(db: Database, config: WebConfig, repo: RepoRow, refresh = true): Promise<string> {
  if (repo.source === 'local') {
    if (!existsSync(repo.workspace) || !statSync(repo.workspace).isDirectory()) {
      throw new Error(`local repository path does not exist: ${repo.workspace}`);
    }
    return repo.workspace;
  }
  if (!repo.installation_id) throw new Error('GitHub repository has no installation');
  const token = await installationToken(db, config, repo.installation_id);
  const workspace = await cloneRepo(config, repo, token);
  if (refresh) {
    try {
      const active = db.prepare(`
        SELECT 1 FROM jobs WHERE type = 'remediate' AND status IN ('queued','running')
          AND user_id = ? AND json_extract(payload, '$.repoId') = ?
      `).get(repo.user_id, repo.id);
      if (active) {
        // A remediation may be editing this checkout; do not reset it underneath.
      } else {
        await refreshRepo(config, repo, token, workspace);
      }
    } catch {
      // A failed refresh should not block detection on the existing checkout.
    }
  }
  return workspace;
}

/**
 * Puts a GitHub workspace back on a clean copy of its branch before a
 * remediation starts, so a previous fix cannot contaminate the next proof.
 * Local checkouts are never reset: they belong to the user.
 */
export async function resetWorkspaceForRemediation(
  db: Database,
  config: WebConfig,
  repo: RepoRow,
): Promise<{ workspace: string; dirty: string[] }> {
  const workspace = await ensureWorkspace(db, config, repo, false);
  if (repo.source === 'github') {
    if (!repo.installation_id) throw new Error('GitHub repository has no installation');
    const token = await installationToken(db, config, repo.installation_id);
    await refreshRepo(config, repo, token, workspace);
  }
  let dirty: string[] = [];
  try {
    dirty = (await git(workspace, ['status', '--porcelain']))
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .filter((line) => {
        // ignore inifore engine artifacts; they are not user changes
        const path = line.slice(3).trim();
        return path !== '.driftlock' && !path.startsWith('.driftlock/') && !path.startsWith('.driftlock\\');
      });
  } catch {
    throw new Error(`workspace is not a git repository: ${workspace}`);
  }
  return { workspace, dirty };
}

/** Rejects traversal and absolute paths before touching the filesystem. */
/** Expands a leading `~` so local paths copied from a file manager work. */
export function expandHomePath(input: string, home = homedir()): string {
  const trimmed = input.trim();
  if (trimmed === '~') return home;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return join(home, trimmed.slice(2));
  return trimmed;
}

export function safeRepoPath(root: string, relativePath: string): string | null {
  if (!relativePath || isAbsolute(relativePath)) return null;
  const rootResolved = resolve(root);
  const target = resolve(rootResolved, relativePath);
  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) return null;
  const rel = relative(rootResolved, target);
  if (rel.split(sep).includes('.git')) return null;
  return target;
}

export async function readWorkspaceFile(root: string, relativePath: string): Promise<string | null> {
  const path = safeRepoPath(root, relativePath);
  if (!path) return null;
  try {
    const content = await readFile(path, 'utf8');
    return content.includes('\u0000') ? null : content;
  } catch {
    return null;
  }
}

export async function git(repo: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return run('git', args, { cwd: repo, env });
}

export async function gitHead(repo: string): Promise<string> {
  return (await git(repo, ['rev-parse', 'HEAD'])).trim();
}

/**
 * Captures the working-tree diff for the files the remediation changed.
 * Intent-to-add makes new files appear in `git diff` without committing.
 */
export async function capturePatch(repo: string, files: readonly string[]): Promise<string> {
  const safe = files.filter((file) => safeRepoPath(repo, file) !== null);
  if (safe.length === 0) return '';
  await git(repo, ['add', '-N', '--', ...safe]).catch(() => '');
  try {
    return await git(repo, ['diff', '--no-color', '--', ...safe]);
  } finally {
    await git(repo, ['reset', '-q', '--', ...safe]).catch(() => '');
  }
}

export async function isGitRepo(path: string): Promise<boolean> {
  try {
    await git(path, ['rev-parse', '--git-dir']);
    return true;
  } catch {
    return false;
  }
}
