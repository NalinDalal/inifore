import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureFrontendBuild, frontendSource, frontendSourceFiles } from './helpers/frontend-source.ts';
import { createTestDatabaseUrl, dropTestDatabase } from './helpers/postgres.ts';

const ROOT = join(import.meta.dirname, '..');

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  const { port } = addr;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function waitFor(url: string, timeoutMs = 15000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function kill(child: ChildProcess): void {
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}

test('architecture boundary: frontend contains no backend imports or server secrets', async () => {
  const banned = [
    'src/backend/', '../web/', 'node:sqlite', 'INIFORE_SECRET', 'DRIFTLOCK_SECRET',
    'GITHUB_APP_', 'GITHUB_CLIENT_SECRET', 'GITHUB_WEBHOOK_SECRET', 'INIFORE_MANAGED_AI_API_KEY',
  ];
  for (const file of await frontendSourceFiles()) {
    const text = await readFile(file, 'utf8');
    for (const marker of banned) {
      assert.equal(text.includes(marker), false, `${file} must not reference ${marker}`);
    }
  }
  const server = await readFile(join(ROOT, 'frontend', 'server.ts'), 'utf8');
  assert.match(server, /INIFORE_FRONTEND_PORT/);
  const source = await frontendSource();
  assert.match(source, /\/api\/v1\//);
});

test('architecture boundary: legacy SSR application is removed', async () => {
  for (const gone of ['src/web', 'src/web/server.ts', 'src/web/app.ts', 'src/web/views', 'src/web/assets', 'src/web/routes/pages.ts', 'src/web/routes/auth.ts']) {
    assert.equal(existsSync(join(ROOT, gone)), false, `${gone} must not exist (legacy SSR removed)`);
  }
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['web'], undefined, 'no legacy web script');
  assert.ok(pkg.scripts['backend'], 'backend script exists');
  assert.ok(pkg.scripts['frontend'], 'frontend script exists');
  assert.ok(pkg.scripts['cli'], 'cli script exists');
  const source = await frontendSource();
  for (const legacy of ['application/x-www-form-urlencoded', 'name="csrf-token"']) {
    assert.equal(source.includes(legacy), false, `frontend must not use legacy SSR form contract ${legacy}`);
  }
  assert.doesNotMatch(source, /(^|[^0-9])\/auth\/(bootstrap|local)/m, 'frontend may only call versioned /api/v1/auth/* endpoints');
});

test('architecture boundary: backend entrypoints do not import SSR view renderers', async () => {
  const banned = ['views/layout', 'views/dashboard', 'views/repos', 'views/login', 'views/changeDetail', 'views/settingsView', 'views/aiSettings', 'views/pulls', 'views/changes'];
  for (const file of ['be/src/backend/api.ts', 'be/src/backend/main.ts']) {
    const text = await readFile(join(ROOT, file), 'utf8');
    for (const marker of banned) {
      assert.equal(text.includes(marker), false, `${file} must not import ${marker}`);
    }
  }
  const cli = await readFile(join(ROOT, 'src/cli-api.ts'), 'utf8');
  assert.doesNotMatch(cli, /from ['"]\.\.?\/(web|backend)\//, 'CLI must not import backend implementation');
  assert.doesNotMatch(cli, /node:sqlite/, 'CLI must not access the database');
  assert.match(cli, /fetch\(/);
});

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

test('architecture boundary: SQLite access is isolated to explicit migration tooling', async () => {
  const runtimeFiles = [
    ...(await listFilesRecursive(join(ROOT, 'src'))),
    ...(await listFilesRecursive(join(ROOT, 'scripts'))),
  ];
  const allowedSqliteFiles = new Set([
    join(ROOT, 'scripts', 'migration', 'sqliteToPostgres.ts'),
    join(ROOT, 'scripts', 'migrate-sqlite-to-postgres.ts'),
  ]);
  for (const file of runtimeFiles) {
    if (allowedSqliteFiles.has(file)) continue;
    const text = await readFile(file, 'utf8');
    for (const marker of ['node:sqlite', 'migration/sqliteToPostgres', 'migrateSqliteToPostgres']) {
      assert.equal(text.includes(marker), false, `${file} must not reference ${marker}`);
    }
  }
  const importer = await readFile(join(ROOT, 'scripts', 'migration', 'sqliteToPostgres.ts'), 'utf8');
  assert.match(importer, /from 'node:sqlite'/);
  const backendMain = await readFile(join(ROOT, 'be', 'src', 'backend', 'main.ts'), 'utf8');
  assert.doesNotMatch(
    backendMain,
    /migrate-sqlite|migration\/sqliteToPostgres|sqlite/i,
    'backend startup must not invoke migration tooling',
  );
});

test('architecture boundary: zero runtime dependencies and no obsolete SSR deps', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), ['drizzle-orm', 'pg']);
  assert.equal(Object.keys(pkg.devDependencies ?? {}).includes('drizzle-kit'), true, 'drizzle-kit required for migrations');
  const tree = await readFile(join(ROOT, 'docs/architecture.md'), 'utf8');
  assert.match(tree, /no legacy SSR application/i);
  assert.doesNotMatch(await readFile(join(ROOT, 'README.md'), 'utf8'), /npm run web\b/);
  assert.doesNotMatch(await readFile(join(ROOT, '.env.example'), 'utf8'), /(^|[^0-9])\/auth\/(bootstrap|local)|\$\{INIFORE_PUBLIC_URL\}\/auth\//);
});

test('process independence: backend runs without frontend, frontend shutdown does not stop backend', { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inifore-arch-'));
  const databaseUrl = await createTestDatabaseUrl();
  const backendPort = await freePort();
  const frontendPort = await freePort();
  await ensureFrontendBuild();
  const env = {
    ...process.env,
    PORT: String(backendPort),
    HOST: '127.0.0.1',
    INIFORE_SECRET: 'arch-test-secret-value',
    INIFORE_PUBLIC_URL: `http://127.0.0.1:${backendPort}`,
    INIFORE_DATA_DIR: dir,
    DRIFTLOCK_DATA_DIR: dir,
    DATABASE_URL: databaseUrl,
    INIFORE_AGENT_CMD: '',
    DRIFTLOCK_AGENT_CMD: '',
  };
  const backend = spawn(process.execPath, ['be/src/backend/main.ts'], { cwd: ROOT, env, stdio: 'ignore' });
  try {
    // Test A: backend alone (no frontend started) initializes and serves health.
    assert.equal(await waitFor(`http://127.0.0.1:${backendPort}/api/v1/healthz`), true, 'backend healthz should come up alone');
    const health = await (await fetch(`http://127.0.0.1:${backendPort}/api/v1/healthz`)).json();
    assert.equal(health.service, 'inifore-backend');

    // Test B (partial): frontend starts separately and serves its client page.
    const frontend = spawn(process.execPath, ['frontend/server.ts'], {
      cwd: ROOT,
      env: { ...env, INIFORE_FRONTEND_PORT: String(frontendPort) },
      stdio: 'ignore',
    });
    try {
      assert.equal(await waitFor(`http://127.0.0.1:${frontendPort}/`), true, 'frontend should serve independently');
      const page = await (await fetch(`http://127.0.0.1:${frontendPort}/`)).text();
      assert.match(page, /<title>Inifore<\/title>/);
      // The page is a shell; the API paths live in the built JS bundle it loads.
      const bundlePath = /src="([^"]+\.js)"/.exec(page)?.[1];
      assert.ok(bundlePath, 'served page must reference its JS bundle');
      const bundle = await (await fetch(`http://127.0.0.1:${frontendPort}${bundlePath}`)).text();
      assert.match(bundle, /\/api\/v1\/dashboard/);
      // The frontend dev server proxies /api to the independent backend.
      const proxied = await fetch(`http://127.0.0.1:${frontendPort}/api/v1/healthz`);
      assert.equal(proxied.status, 200);
      const proxiedBody = await proxied.json();
      assert.equal(proxiedBody.service, 'inifore-backend');
    } finally {
      kill(frontend);
    }

    // Test C/J: frontend stopped; backend (no SSR server involved) still healthy.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const after = await fetch(`http://127.0.0.1:${backendPort}/api/v1/healthz`).catch(() => null);
    assert.ok(after && after.ok, 'backend must survive frontend shutdown');
    const body = await after.json();
    assert.equal(body.ok, true);
  } finally {
    kill(backend);
    await dropTestDatabase(databaseUrl).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});
