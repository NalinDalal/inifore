#!/usr/bin/env node
// One-command local start for a personal Inifore setup.
// Starts the backend daemon and static frontend together with safe local
// defaults: local sign-in, local folders, 15-minute auto-sync, and autopilot.
// Any value you already set in the environment or .env still wins.
//
// Usage: npm run app                 # start and open the browser
//        INIFORE_NO_OPEN=1 npm run app   # do not open the browser

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const envFile = resolve(ROOT, '.env');
const envText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';

function inProcessOrFile(key) {
  if (process.env[key] !== undefined && process.env[key] !== '') return true;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=`, 'm').test(envText);
}
function firstOrDefault(keys, fallback) {
  for (const key of keys) {
    if (process.env[key] !== undefined && process.env[key] !== '') return process.env[key];
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=\\s*(.*)$`, 'm').exec(envText);
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return fallback;
}

const defaults = {};
function setDefault(target, keys, value) {
  if (keys.some((key) => inProcessOrFile(key))) return;
  defaults[target] = value;
}

setDefault('INIFORE_ALLOW_LOCAL_AUTH', ['INIFORE_ALLOW_LOCAL_AUTH', 'DRIFTLOCK_ALLOW_LOCAL_AUTH'], '1');
setDefault('INIFORE_ALLOW_LOCAL_REPOS', ['INIFORE_ALLOW_LOCAL_REPOS', 'DRIFTLOCK_ALLOW_LOCAL_REPOS'], '1');
setDefault('INIFORE_AUTO_SYNC_MS', ['INIFORE_AUTO_SYNC_MS', 'DRIFTLOCK_AUTO_SYNC_MS'], '900000');
setDefault('INIFORE_AUTOPILOT', ['INIFORE_AUTOPILOT', 'DRIFTLOCK_AUTOPILOT'], '1');
setDefault('PORT', ['PORT'], '3000');
setDefault('HOST', ['HOST'], '127.0.0.1');
setDefault('INIFORE_FRONTEND_PORT', ['INIFORE_FRONTEND_PORT'], '5173');

// If the user has no AI provider configured yet and OpenCode is installed,
// use its real agent as the default so remediation works out of the box.
const hasAgentConfig = [
  'INIFORE_AGENT_CMD', 'DRIFTLOCK_AGENT_CMD',
  'INIFORE_MANAGED_AI_API_KEY', 'DRIFTLOCK_MANAGED_AI_API_KEY',
  'OPENAI_API_KEY', 'OPENAI_MODEL', 'INIFORE_MODEL', 'DRIFTLOCK_MODEL',
].some((key) => inProcessOrFile(key));
if (!hasAgentConfig) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const found = spawnSync(finder, ['opencode'], { stdio: 'ignore' });
  if (found.status === 0) defaults.INIFORE_AGENT_CMD = 'opencode run';
}

const env = { ...process.env, ...defaults };
const host = firstOrDefault(['HOST'], '127.0.0.1');
const port = firstOrDefault(['PORT'], '3000');
const frontendPort = firstOrDefault(['INIFORE_FRONTEND_PORT'], '5173');
const browsableHost = host === '0.0.0.0' ? '127.0.0.1' : host;
const backendUrl = `http://${browsableHost}:${port}`;
const frontendUrl = `http://${browsableHost}:${frontendPort}/`;
if (!inProcessOrFile('INIFORE_PROXY_TARGET')) env.INIFORE_PROXY_TARGET = backendUrl;

function start(file, label) {
  const child = spawn(process.execPath, ['--env-file-if-exists=.env', file], { cwd: ROOT, env, stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`[inifore] ${label} stopped unexpectedly (${signal || code}). Stopping the other process.`);
    shutdown(code ?? 1);
  });
  return child;
}

let stopping = false;
const children = [];
function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(exitCode), 400).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`[inifore] starting local mode: backend ${backendUrl}, frontend ${frontendUrl} (local folders + auto-sync every 15m + autopilot)`);
if (defaults.INIFORE_AGENT_CMD) console.log(`[inifore] no AI configured; using "${defaults.INIFORE_AGENT_CMD}"`);
children.push(start('src/backend/main.ts', 'backend'));
children.push(start('src/frontend/main.ts', 'frontend'));

async function waitForBackend() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${backendUrl}/api/v1/healthz`);
      if (res.ok) return true;
    } catch { /* not ready */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  }
  return false;
}

function openBrowser(url) {
  if (process.env.INIFORE_NO_OPEN || !process.stdout.isTTY) return;
  try {
    if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  } catch { /* opening a browser is best-effort */ }
}

waitForBackend().then((ok) => {
  if (stopping) return;
  if (ok) {
    console.log(`[inifore] ready: ${frontendUrl}`);
    console.log('[inifore] press Ctrl+C to stop');
    openBrowser(frontendUrl);
  } else {
    console.error('[inifore] backend did not become ready in time');
  }
});
