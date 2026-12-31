import { spawn, type ChildProcess } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';

/**
 * Shared helpers for tests that spawn the real backend process. Extracted so
 * fresh-install, restart, concurrency and end-to-end suites drive the same
 * production entry point (`be/src/backend/main.ts`) with identical env hygiene.
 *
 * Nothing here touches the three legacy SQLite files; every spawned backend is
 * pointed at a temporary `inifore_test_*` database.
 */

export const ROOT = resolve(import.meta.dirname, '../..');
export const PROCESS_SECRET = 'phase2b5-process-secret-value';
export const WEBHOOK_SECRET = 'phase2b5-webhook-secret';

export interface OpsLogEntry {
  ts: string;
  level: string;
  component: string;
  event: string;
  message: string;
  [key: string]: unknown;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, ms);
    timer.unref?.();
  });
}

export async function waitFor(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  const suffix = lastError instanceof Error ? `; last error: ${lastError.message}` : '';
  throw new Error(`timed out waiting for ${label}${suffix}`);
}

export async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const { port } = address;
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return port;
}

export interface ExitResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface SpawnedBackend {
  child: ChildProcess;
  exit: Promise<ExitResult>;
  logs: () => string;
}

export function spawnBackend(env: NodeJS.ProcessEnv, cwd: string = ROOT): SpawnedBackend {
  let logs = '';
  const child = spawn(process.execPath, ['be/src/backend/main.ts'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
  child.stderr?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
  const exit = new Promise<ExitResult>((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
  });
  return { child, exit, logs: () => logs };
}

export async function waitForExit(backend: SpawnedBackend, timeoutMs = 20_000): Promise<ExitResult> {
  return new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      try { backend.child.kill('SIGKILL'); } catch { /* already gone */ }
      rejectExit(new Error(`timed out waiting for backend exit; logs: ${backend.logs()}`));
    }, timeoutMs);
    timer.unref();
    void backend.exit.then(
      (result) => { clearTimeout(timer); resolveExit(result); },
      (error: unknown) => { clearTimeout(timer); rejectExit(error); },
    );
  });
}

export function killBackend(backend: SpawnedBackend | null): void {
  if (!backend) return;
  if (backend.child.exitCode === null && backend.child.signalCode === null) {
    try { backend.child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

export interface HealthProbe {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Probes health. A refused connection is reported as a thrown error so callers
 * can distinguish "not listening yet" from "listening and unhealthy".
 */
export async function fetchHealth(base: string): Promise<HealthProbe> {
  const response = await fetch(`${base}/api/v1/healthz`);
  const body = await response.json() as Record<string, unknown>;
  return { status: response.status, body };
}

export async function waitForHealth(base: string, timeoutMs = 30_000): Promise<void> {
  await waitFor(async () => {
    try {
      const probe = await fetchHealth(base);
      return probe.status === 200 && probe.body['ok'] === true;
    } catch {
      return false;
    }
  }, timeoutMs, 'backend health');
}

export function parseLogLines(logs: string): OpsLogEntry[] {
  const entries: OpsLogEntry[] = [];
  for (const line of logs.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      entries.push(JSON.parse(trimmed) as OpsLogEntry);
    } catch {
      // Partially flushed line; ignore.
    }
  }
  return entries;
}

/** Environment for a spawned backend: no GitHub/agent/AI credentials, no cron. */
export function backendEnv(input: {
  port: number;
  databaseUrl: string;
  dataDir: string;
  base: string;
  overrides?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(input.port),
    HOST: '127.0.0.1',
    DATABASE_URL: input.databaseUrl,
    INIFORE_SECRET: PROCESS_SECRET,
    DRIFTLOCK_SECRET: PROCESS_SECRET,
    INIFORE_PUBLIC_URL: input.base,
    DRIFTLOCK_PUBLIC_URL: input.base,
    INIFORE_FRONTEND_URL: input.base,
    INIFORE_DATA_DIR: input.dataDir,
    DRIFTLOCK_DATA_DIR: input.dataDir,
    INIFORE_ALLOW_LOCAL_AUTH: '0',
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '0',
    INIFORE_ALLOW_LOCAL_REPOS: '1',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '1',
    INIFORE_BOOTSTRAP_TOKEN: '',
    INIFORE_AGENT_CMD: '',
    DRIFTLOCK_AGENT_CMD: '',
    INIFORE_MANAGED_AI_API_KEY: '',
    DRIFTLOCK_MANAGED_AI_API_KEY: '',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: '',
    INIFORE_MODEL: '',
    DRIFTLOCK_MODEL: '',
    GITHUB_APP_ID: '',
    GITHUB_APP_SLUG: '',
    GITHUB_APP_PRIVATE_KEY: '',
    GITHUB_CLIENT_ID: '',
    GITHUB_CLIENT_SECRET: '',
    GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
    INIFORE_AUTO_SYNC_MS: '0',
    DRIFTLOCK_AUTO_SYNC_MS: '0',
    INIFORE_AUTOPILOT: '0',
    DRIFTLOCK_AUTOPILOT: '0',
    INIFORE_JOB_TIMEOUT_MS: '60000',
    DRIFTLOCK_JOB_TIMEOUT_MS: '60000',
    INIFORE_TEST_CMD: 'true',
    DRIFTLOCK_TEST_CMD: 'true',
    ...input.overrides,
  };
}

/** Reserves a free loopback port for a backend that will be spawned next. */
export async function reservePort(): Promise<{ port: number; base: string }> {
  const port = await freePort();
  return { port, base: `http://127.0.0.1:${port}` };
}
