import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface AgentRunResult {
  exit: number | null;
  timedOut: boolean;
  durationMs: number;
  logPath: string;
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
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
  return new Promise((resolve) => {
    const child = spawn(`${command} ${shellQuote(prompt)}`, {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      out += `\n[inifore] agent timed out after ${timeoutMs}ms\n`;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, timeoutMs);
    child.on('error', async (error) => {
      clearTimeout(timer);
      out += `\n[inifore] agent spawn error: ${String(error)}\n`;
      await writeFile(logPath, out, 'utf8').catch(() => {});
      resolve({ exit: null, timedOut, durationMs: Date.now() - started, logPath });
    });
    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      if (signal && code === null) out += `\n[inifore] agent exited via signal ${signal}\n`;
      await writeFile(logPath, out, 'utf8').catch(() => {});
      resolve({ exit: code, timedOut, durationMs: Date.now() - started, logPath });
    });
  });
}
