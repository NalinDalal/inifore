// Minimal structured agent loop: a step function inspects prior tool
// results and proposes the next batch of tool calls (or null to stop).
// This is the Pi-style turn loop reduced to Inifore's needs — the caller
// (fixRun/proof engine) still owns rounds, retries, and final status.
// The existing shell-agent adapter remains the default executor; loops
// like this serve in-process/structured executors.

import type { ToolCall, ToolContext, ToolResult } from './tools/types.ts';
import type { ToolRuntime } from './tools/registry.ts';

/** Structural subset of ToolRuntime needed by the loop (allows thin adapters). */
export interface AgentLoopRuntime {
  executeBatch(calls: readonly ToolCall[], overrides?: Partial<ToolContext>): Promise<ToolResult[]>;
}

export interface AgentStepContext {
  step: number;
  /** Remediation round (1-based), supplied by fixRun when used there. */
  round?: number;
  results: readonly ToolResult[];
}

export type AgentStep = (
  ctx: AgentStepContext,
) => Promise<readonly ToolCall[] | null> | readonly ToolCall[] | null;

export interface AgentToolLoopResult {
  results: ToolResult[];
  steps: number;
  stoppedReason: 'no_more_calls' | 'max_steps' | 'cancelled';
}

export async function runAgentToolLoop(opts: {
  runtime: AgentLoopRuntime;
  step: AgentStep;
  maxSteps?: number;
  round?: number;
  signal?: AbortSignal;
}): Promise<AgentToolLoopResult> {
  const maxSteps = opts.maxSteps ?? 8;
  const results: ToolResult[] = [];
  let steps = 0;
  for (let step = 1; step <= maxSteps; step += 1) {
    if (opts.signal?.aborted) {
      return { results, steps, stoppedReason: 'cancelled' };
    }
    steps = step;
    const calls = await opts.step({ step, round: opts.round, results });
    if (!calls || calls.length === 0) {
      return { results, steps: step - 1, stoppedReason: 'no_more_calls' };
    }
    const batch = await opts.runtime.executeBatch(calls, opts.round !== undefined ? { round: opts.round } : undefined);
    results.push(...batch);
    if (opts.signal?.aborted) {
      return { results, steps: step, stoppedReason: 'cancelled' };
    }
  }
  return { results, steps: maxSteps, stoppedReason: 'max_steps' };
}
