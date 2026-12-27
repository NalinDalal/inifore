// Convenience wrapper around the same model/tool state machine used by
// fixRun: createLlmToolStep + runAgentToolLoop. Kept as one implementation
// so standalone callers and fixRun share limits, redaction, and call IDs.

import { DEFAULT_MODEL_LOOP_LIMITS } from './defaults.ts';
import { createLlmToolStep } from './index.ts';
import { runAgentToolLoop } from '../agentLoop.ts';
import type { ModelAdapter, ModelLoopEvent, ModelLoopLimits, ModelLoopResult, ModelMessage, ModelUsage } from './types.ts';
import type { ToolCall, ToolDefinitionInfo, ToolEventHandler, ToolResult } from '../tools/types.ts';

export { DEFAULT_MODEL_LOOP_LIMITS };
export type { ModelLoopEvent, ModelLoopLimits, ModelLoopResult };

export interface ModelLoopOptions {
  adapter: ModelAdapter;
  model: string;
  system?: string;
  userPrompt: string;
  toolDefinitions: readonly import('./types.ts').ModelToolDefinition[];
  executeTools: (calls: readonly ToolCall[]) => Promise<ToolResult[]>;
  limits?: Partial<ModelLoopLimits>;
  signal?: AbortSignal;
  onEvent?: (event: ModelLoopEvent) => void;
  onToolEvent?: ToolEventHandler;
}

export async function runModelToolLoop(opts: ModelLoopOptions): Promise<ModelLoopResult> {
  const limits: ModelLoopLimits = { ...DEFAULT_MODEL_LOOP_LIMITS, ...(opts.limits ?? {}) };
  const events: ModelLoopEvent[] = [];
  const usage: ModelUsage[] = [];
  const results: ToolResult[] = [];
  let messages: ModelMessage[] = [];
  const emit = (e: ModelLoopEvent): void => {
    events.push(e);
    if (e.detail?.usage) usage.push(e.detail.usage as ModelUsage);
    try { opts.onEvent?.(e); } catch { /* observer must not break loop */ }
  };
  const toolDefs = opts.toolDefinitions.map((d) => ({
    name: d.name,
    description: d.description,
    sideEffect: 'read' as const,
    concurrency: 'parallel' as const,
    input: { fields: {} },
  })) as readonly ToolDefinitionInfo[];
  const step = createLlmToolStep({
    adapter: opts.adapter,
    model: opts.model,
    tools: toolDefs,
    context: {
      repo: '(standalone)', maxRounds: 1, testCommand: '',
      impacts: [], bodies: {}, events: [], acceptanceCriteria: [], feedbackPath: null,
    },
    limits,
    signal: opts.signal,
    system: opts.system,
    initialPrompt: opts.userPrompt,
    onEvent: emit,
    onMessages: (m) => { messages = m; },
  });
  const runtime = {
    executeBatch: async (calls: readonly ToolCall[]) => {
      const batch = await opts.executeTools(calls);
      results.push(...batch);
      try { await opts.onToolEvent?.({ type: batch.every((r) => r.ok) ? 'tool.completed' : 'tool.failed', name: calls[0]?.name ?? 'batch', error: batch.find((r) => r.error)?.error?.message }); } catch { /* ignore */ }
      return batch;
    },
  };
  const loop = await runAgentToolLoop({ runtime, step, maxSteps: limits.maxTurns, signal: opts.signal });
  const lastError = [...events].reverse().find((e) => e.type === 'model.error');
  const errCode = lastError?.detail?.['code'];
  const stoppedReason: ModelLoopResult['stoppedReason'] =
    loop.stoppedReason === 'cancelled' ? 'cancelled' :
    loop.stoppedReason === 'max_steps' ? 'max_turns' :
    errCode === 'repeated_calls' ? 'repeated_calls' :
    errCode === 'limits' ? 'max_calls' :
    lastError ? 'error' : 'done';
  return {
    messages, results, stoppedReason,
    error: lastError?.detail ? { code: String(errCode ?? 'error'), message: String(lastError.detail['message'] ?? '') } : undefined,
    totalCalls: results.length, usage, events,
  };
}
