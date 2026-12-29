#!/usr/bin/env node
// Development: starts the backend API (default :3000) and the frontend dev
// server (default :5173) as independent processes. The frontend proxies /api
// and SSE to the backend. Use `npm run dev:backend` / `npm run dev:frontend`
// to run either process alone.

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const children = [];
let stopping = false;

function start(file, label) {
  const child = spawn(process.execPath, ['--env-file-if-exists=.env', file], { cwd: ROOT, stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`[inifore] ${label} stopped unexpectedly (${signal || code}). Stopping the other process.`);
    shutdown(code ?? 1);
  });
  return child;
}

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

children.push(start('src/backend/main.ts', 'backend'));
children.push(start('src/frontend/main.ts', 'frontend'));
