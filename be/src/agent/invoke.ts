import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { sanitizeEnv } from '../security/config.ts';

export interface AgentRunResult {
  exit: number | null;
  timedOut: boolean;
  durationMs: number;
  logPath: string;
}

/**
 * Splits a command line into an executable and argv without invoking a shell.
 * Supports single/double quotes and backslash escapes so commands such as
 * `opencode run -m "provider/model"` keep their arguments intact.
 */
function tokenizeCommand(cmd: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let hasToken = false;

  for (const ch of cmd) {
    if (escaped) {
      current += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      else current += ch;
      hasToken = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (escaped) current += '\\';
  if (hasToken) tokens.push(current);
  return tokens;
}

export function parseAgentCmd(cmd: string): { executable: string; args: string[] } {
  const tokens = tokenizeCommand(cmd.trim());
  const executable = tokens[0] ?? '';
  return { executable, args: tokens.slice(1) };
}

export async function runAgentCommand(
  command: string,
  prompt: string,
  cwd: string,
  logPath: string,
  timeoutMs = 10 * 60 * 1000,
): Promise<AgentRunResult> {
  await mkdir(dirname(logPath), { recursive: true });
  const started = Date.now();
  const parsed = parseAgentCmd(command);

  return new Promise((resolve) => {
    // P0: use shell: false and sanitized environment. The prompt is a single
    // argv element so no shell parsing or glob expansion can alter it.
    const child = spawn(parsed.executable, [...parsed.args, prompt], {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: sanitizeEnv(),
    });

    let out = '';
    let err = '';
    let timedOut = false;

    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      resolve({
        exit: null,
        timedOut: true,
        durationMs: Date.now() - started,
        logPath,
      });
    }, timeoutMs);

    child.on('error', async (error) => {
      clearTimeout(timer);
      out += `\n[inifore] agent spawn error: ${String(error)}\n`;
      await writeFile(logPath, out + err, 'utf8').catch(() => {});
      resolve({ exit: null, timedOut, durationMs: Date.now() - started, logPath });
    });

    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      if (signal && code === null) out += `\n[inifore] agent exited via signal ${signal}\n`;
      await writeFile(logPath, out + err, 'utf8').catch(() => {});
      resolve({ exit: code, timedOut, durationMs: Date.now() - started, logPath });
    });
  });
}
