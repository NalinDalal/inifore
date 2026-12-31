import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Shared access to the web client's sources for tests.
 *
 * The client is a React + TypeScript app under `frontend/` (with `app.html`
 * as the build entry while the legacy single-file client still exists), so
 * tests that used to read one `frontend/index.html` now read every source
 * file concatenated — the same assertions, over the same strings, spread
 * across modules.
 */

const ROOT = join(import.meta.dirname, '..', '..');

/** Client source files: everything under `frontend/src` plus the entry files. */
export async function frontendSourceFiles(): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(ts|tsx|css)$/.test(entry.name)) files.push(full);
    }
  };
  const src = join(ROOT, 'frontend', 'src');
  if (existsSync(src)) await walk(src);
  for (const name of ['app.html', 'index.html', 'server.ts', 'vite.config.ts']) {
    const full = join(ROOT, 'frontend', name);
    if (existsSync(full)) files.push(full);
  }
  return files;
}

/** The whole web client as one string, for regex assertions. */
export async function frontendSource(): Promise<string> {
  const files = await frontendSourceFiles();
  const parts = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  return parts.join('\n');
}

async function newestMtime(dir: string): Promise<number> {
  let newest = 0;
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const info = await stat(full);
        if (info.mtimeMs > newest) newest = info.mtimeMs;
      }
    }
  };
  await walk(dir);
  return newest;
}

/**
 * Build `frontend/dist` when it is missing or older than the client sources.
 *
 * The static server and the architecture test serve the built bundle, so a
 * stale or absent build would make them check yesterday's code.
 */
export async function ensureFrontendBuild(): Promise<void> {
  const frontend = join(ROOT, 'frontend');
  const built = ['index.html', 'app.html']
    .map((name) => join(frontend, 'dist', name))
    .find((candidate) => existsSync(candidate));
  const sourceDir = join(frontend, 'src');
  let newestInput = existsSync(sourceDir) ? await newestMtime(sourceDir) : 0;
  for (const name of ['app.html', 'index.html', 'vite.config.ts']) {
    const full = join(frontend, name);
    if (!existsSync(full)) continue;
    const mtime = (await stat(full)).mtimeMs;
    if (mtime > newestInput) newestInput = mtime;
  }
  if (built && (await stat(built)).mtimeMs >= newestInput) return;

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['--prefix', 'frontend', 'run', 'build'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (result.status !== 0) {
    throw new Error(`frontend build failed (run \`npm install --prefix frontend\` first):\n${result.stdout}\n${result.stderr}`);
  }
}
