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

export function parseAgentCmd(cmd: string): { executable: string; args: string[] } {
  const trimmed = cmd.trim();
  const firstSpaceIdx = trimmed.indexOf(' ');
  
  if (firstSpaceIdx === -1) {
    return { executable: trimmed, args: [] };
  }
  
  const executable = trimmed.substring(0, firstSpaceIdx);
  const args = trimmed.substring(firstSpaceIdx + 1).trim()
    .split(/\s+/)
    .filter((arg) => arg.length > 0);
  
  return { executable, args };
}

/** Shell-escaped quote for legacy compatibility (deprecated: use parseAgentCmd + shell: false) */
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
  const parsed = parseAgentCmd(command);
  
  return new Promise((resolve) => {
    // P0: use shell: false and sanitized environment
    const child = spawn(parsed.executable, parsed.args, {
      cwd,
      shell: false, // Prevent shell injection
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
        logPath: '',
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
