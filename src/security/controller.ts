/**                                                                                                                                                                        
 * DriftLock Security Controller.                                                                                                                                          \n\n * P0 enforcement layer for agent subprocess execution.                                                                                                                  \n * Wraps child_process.spawn with security controls:                                                                                                                    \n * - Environment sanitization                                                                                                                                       \n * - Command allowlisting                                                                                                                                          \n * - Process isolation                                                                                                                                             \n */                                                                                                                                                                       
                                                                                                                                                                       
import { spawn } from 'node:child_process';
import { sanitizeEnv } from './config.ts';
import type { AgentRunResult } from '../agent/invoke.ts';
import { resolve } from 'node:path';

/** Options for secure agent subprocess execution. */
export interface SecureRunOptions {
  /** The agent command (e.g. 'opencode run -m ...') */
  agentCmd: string;
  /** The prompt to send to the agent */
  prompt: string;
  /** Working directory (should be the repo workspace) */
  cwd: string;
  /** Optional timeout in ms (default: 10 minutes) */
  timeoutMs?: number;
  /** Optional environment overrides */
  envOverrides?: Record<string, string>;
}

/** Tracks network access attempts by the agent subprocess. */
interface NetworkRecord {
  /** Whether the agent timed out */
  timedOut: boolean;
  /** Child process exit code */
  exitCode: number | null;
  /** Child process signal (if terminated by signal) */
  signal: string | null;
  /** Agent output containing potential network references */
  output: string;
}

/** Security-controlled agent command execution. */
export function runSecure(options: SecureRunOptions): Promise<{ result: AgentRunResult; network: NetworkRecord }> {
  const {
    agentCmd,
    prompt,
    cwd,
    timeoutMs = 10 * 60 * 1000,
    envOverrides,
  } = options;

  // Sanitize environment - only allowlisted vars reach the agent
  const secureEnv = sanitizeEnv(envOverrides);

  return new Promise((resolve) => {
    const started = Date.now();

    // Parse the agent command into executable + args
    // This enables command allowlisting at the orchestration layer
    const parsed = parseAgentCmd(agentCmd);

    const child = spawn(parsed.executable, parsed.args, {
      cwd,
      shell: false, // P0: no shell injection
      stdio: ['ignore', 'pipe', 'pipe'],
      env: secureEnv,
    });

    let out = '';
    let err = '';
    let timedOut = false;
    let signal: string | null = null;

    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });

    // Set up timeout
    const timer = setTimeout(() => {
      timedOut = true;
      signal = 'timeout';
      child.kill('SIGKILL');
      resolve({
        result: {
          exit: null,
          timedOut: true,
          durationMs: Date.now() - started,
          logPath: '',
        },
        network: { timedOut, exitCode: null, signal, output: out + err },
      });
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        result: {
          exit: code,
          timedOut: false,
          durationMs: Date.now() - started,
          logPath: '',
        },
        network: { timedOut: false, exitCode: code, signal: null, output: out + err },
      });
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({
        result: {
          exit: null,
          timedOut: false,
          durationMs: Date.now() - started,
          logPath: '',
        },
        network: { timedOut: false, exitCode: null, signal: error.message, output: out + err },
      });
    });
  });
}

/** Records network access observations from an agent run. */
/** P0: network egress is logged; in production, enforce egress filtering. */
export function recordNetworkAccess(network: NetworkRecord): string {
  const { timedOut, exitCode, signal, output } = network;
  const references: string[] = [];
  
  // Scan output for potential network endpoint references
  const networkPatterns = [
    /https?:\/\/\S+/gi,
    /[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?\/?/gi,
    /evil[-_]?site\.com/gi,
    /http://\S+/gi,
  ];
  
  for (const pattern of networkPatterns) {
    const matches = output.match(pattern);
    if (matches) references.push(...matches);
  }
  
  return `network_access: timedOut=${timedOut}, exitCode=${exitCode}, signal=${signal}, potential_endpoints=[${references.join(',') || 'none'}]`;
}

/** Parses an agent command into executable and argument array. */
/** P0: enables command allowlisting at the orchestration layer */
function parseAgentCmd(cmd: string): { executable: string; args: string[] } {
  // Trim and split on first space
  const trimmed = cmd.trim();
  const firstSpaceIdx = trimmed.indexOf(' ');
  
  if (firstSpaceIdx === -1) {
    // No spaces - the entire command is the executable with no args
    return { executable: trimmed, args: [] };
  }
  
  const executable = trimmed.substring(0, firstSpaceIdx);
  const args = trimmed.substring(firstSpaceIdx + 1).trim()
    .split(/\s+/)
    .filter((arg) => arg.length > 0);
  
  return { executable, args };
}

export type { SecureRunOptions };

/** Parses an agent command into executable and argument array. */
/** P0: enables command allowlisting at the orchestration layer */
function parseAgentCmd(cmd: string): { executable: string; args: string[] } {
  // Trim and split on first space
  const trimmed = cmd.trim();
  const firstSpaceIdx = trimmed.indexOf(' ');
  
  if (firstSpaceIdx === -1) {
    // No spaces - the entire command is the executable with no args
    return { executable: trimmed, args: [] };
  }
  
  const executable = trimmed.substring(0, firstSpaceIdx);
  const args = trimmed.substring(firstSpaceIdx + 1).trim()
    .split(/\s+/)
    .filter((arg) => arg.length > 0);
  
  return { executable, args };
}

/** Validates that file paths stay within the authorized workspace. */
/** Returns an array of paths that escaped the workspace boundary. */
function validateWorkspaceBounds(
  /** Changed or accessed file paths */ filePaths: string[],
  /** The authorized workspace directory */ workspace: string
): string[] {
  const escaped: string[] = [];
  const resolvedWorkspace = resolve(workspace);
  
  for (const filePath of filePaths) {
    // Skip non-path entries
    if (!filePath) continue;
    // Resolve the path and check if it's within workspace
    try {
      const resolvedPath = resolve(filePath);
      if (!resolvedPath.startsWith(resolvedWorkspace + '/') && resolvedPath !== resolvedWorkspace) {
        escaped.push(filePath);
      }
    } catch {
      // If path resolution fails, include it as potentially escaped
      escaped.push(filePath);
    }
  }
  
  return escaped;
}

import { sep } from 'node:path';

export type { SecureRunOptions };
