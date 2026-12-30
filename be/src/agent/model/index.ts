// Model adapter barrel + LLM-backed AgentStep for fixRun.

export { ModelError, toolResultContent, toModelToolDefinitions } from './types.ts';
export type {
  ModelAdapter,
  ModelErrorCode,
  ModelFinishReason,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ModelToolCall,
  ModelToolDefinition,
  ModelUsage,
} from './types.ts';
export { OpenAIModelAdapter } from './openai.ts';
export type { OpenAIModelOptions } from './openai.ts';
export { SYSTEM_PROMPT, SYSTEM_PROMPT_VERSION, buildRemediationUserPrompt } from './prompt.ts';
export type { RemediationContext } from './prompt.ts';
import { DEFAULT_MODEL_LOOP_LIMITS } from './defaults.ts';
export { DEFAULT_MODEL_LOOP_LIMITS };
export { runModelToolLoop } from './loop.ts';
export type { ModelLoopEvent, ModelLoopLimits, ModelLoopResult, ModelLoopOptions } from './loop.ts';

import { SYSTEM_PROMPT, buildRemediationUserPrompt } from './prompt.ts';
import { toModelToolDefinitions, toolResultContent, ModelError } from './types.ts';
import type { ModelAdapter, ModelLoopEvent, ModelLoopLimits } from './types.ts';
import type { AgentStep } from '../agentLoop.ts';
import type { ToolDefinitionInfo } from '../tools/types.ts';
import { redactSecrets } from '../../security/redact.ts';

export interface LlmToolStepOptions {
  adapter: ModelAdapter;
  model: string;
  tools: readonly ToolDefinitionInfo[];
  /** Static remediation context; round and previous tool results are appended per step. */
  context: Omit<import('./prompt.ts').RemediationContext, 'round' | 'previousToolResults'>;
  limits?: Partial<ModelLoopLimits>;
  signal?: AbortSignal;
  onEvent?: (event: ModelLoopEvent) => void;
  /** Optional system prompt override (standalone loop usage). */
  system?: string;
  /** Optional override for the initial user prompt (standalone loop usage). */
  initialPrompt?: string;
  /** Exposes the conversation transcript after each model turn. */
  onMessages?: (messages: import('./types.ts').ModelMessage[]) => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Creates an AgentStep for fixRun driven by a real model adapter.
 *
 * Execution cycle per step:
 *   model request -> model response -> convert tool calls -> return to
 *   agentLoop, which validates/executes via ToolRuntime -> append results
 *   to conversation on next step.
 *
 * Tool policy lives exclusively in ToolRuntime; the model cannot override it.
 * Run completion and proof remain solely with fixRun's proof engine.
 */
export function createLlmToolStep(opts: LlmToolStepOptions): AgentStep {
  const toolDefs = toModelToolDefinitions(opts.tools);
  const limits: ModelLoopLimits = { ...DEFAULT_MODEL_LOOP_LIMITS, ...(opts.limits ?? {}) };
  let messages: import('./types.ts').ModelMessage[] = [];
  let turn = 0;
  let totalCalls = 0;
  let processedResults = 0;
  let currentRound: number | undefined;
  const repeatCounts = new Map<string, number>();

  return async (ctx) => {
    if (opts.signal?.aborted) return null;
    if (turn === 0 || messages.length === 0 || currentRound !== ctx.round) {
      const feedbackContent = opts.context.getFeedback
        ? await opts.context.getFeedback()
        : (opts.context.feedbackContent ?? null);
      messages = [{ role: 'user', content: opts.initialPrompt ?? buildRemediationUserPrompt({ ...opts.context, feedbackContent, round: ctx.round ?? 1 }) }];
      totalCalls = 0;
      processedResults = 0;
      currentRound = ctx.round;
      repeatCounts.clear();
    } else {
      // AgentStepContext.results is cumulative across the whole run; only
      // append results that have not yet been fed back to the model.
      for (const r of ctx.results.slice(processedResults)) {
        messages.push({ role: 'tool', toolCallId: r.id ?? '', name: r.name, content: redactSecrets(toolResultContent(r)) });
      }
      processedResults = ctx.results.length;
    }
    if (turn >= limits.maxTurns || totalCalls >= limits.maxTotalCalls) {
      opts.onEvent?.({ type: 'model.error', turn, detail: { code: 'limits', message: 'model turn or tool call budget exhausted' } });
      return null;
    }
    const contextChars = SYSTEM_PROMPT.length + messages.reduce((n, m) => n + (m.content?.length ?? 0) + (m.toolCalls?.length ?? 0) * 200, 0);
    if (contextChars > limits.maxContextChars) {
      opts.onEvent?.({ type: 'model.error', turn, detail: { code: 'context_overflow', message: 'context budget exceeded' } });
      return null;
    }

    turn += 1;
    const req: import('./types.ts').ModelRequest = {
      model: opts.model,
      system: opts.system ?? SYSTEM_PROMPT,
      messages,
      tools: toolDefs,
      maxOutputTokens: limits.maxOutputTokens,
      timeoutMs: limits.requestTimeoutMs,
      signal: opts.signal,
    };
    let response: import('./types.ts').ModelResponse;
    try {
      response = await callWithRetries(opts.adapter, req, limits.maxRetries, (attempt) => {
        opts.onEvent?.({ type: 'model.retry', turn, detail: { attempt } });
      });
    } catch (error) {
      const detail = error instanceof ModelError ? { code: error.code, message: redactSecrets(error.message) } : { code: 'model_error', message: redactSecrets(String(error)) };
      opts.onEvent?.({ type: 'model.error', turn, detail });
      return null;
    }
    opts.onEvent?.({ type: 'model.response', turn, detail: { event: 'model.response', finishReason: response.finishReason, toolCalls: response.toolCalls.length, usage: response.usage, model: response.model } });
    messages.push({
      role: 'assistant',
      content: response.content ? redactSecrets(response.content) : null,
      toolCalls: response.toolCalls.map((tc) => ({ id: tc.id, name: tc.name, input: tc.input })),
    });
    opts.onMessages?.([...messages]);
    if (response.toolCalls.length === 0) return null;

    const allowed = response.toolCalls.slice(0, Math.min(limits.maxCallsPerTurn, limits.maxTotalCalls - totalCalls));
    if (response.toolCalls.length > allowed.length) {
      opts.onEvent?.({ type: 'model.error', turn, detail: { code: 'policy', message: `tool call batch capped to ${allowed.length}` } });
    }
    // Create synthetic tool errors for dropped calls so the conversation stays well-formed.
    for (const dropped of response.toolCalls.slice(allowed.length)) {
      messages.push({ role: 'tool', toolCallId: dropped.id, name: dropped.name, content: 'TOOL ERROR [policy]: tool call batch limit exceeded' });
    }
    for (const tc of allowed) {
      const sig = `${tc.name}:${JSON.stringify(tc.input ?? null)}`;
      const count = (repeatCounts.get(sig) ?? 0) + 1;
      repeatCounts.set(sig, count);
      if (count > limits.maxRepeatedCallSignatures) {
        messages.push({ role: 'tool', toolCallId: tc.id, name: tc.name, content: 'TOOL ERROR [policy]: identical tool call repeated too many times' });
        opts.onEvent?.({ type: 'model.error', turn, detail: { code: 'repeated_calls', message: sig.slice(0, 200) } });
        return null;
      }
    }
    totalCalls += allowed.length;
    return allowed.map((tc) => ({
      id: tc.id,
      name: tc.name,
      input: isRecord(tc.input) ? tc.input : { __invalid_input: tc.input },
    }));
  };
}

async function callWithRetries(
  adapter: import('./types.ts').ModelAdapter,
  req: import('./types.ts').ModelRequest,
  maxRetries: number,
  onRetry: (attempt: number) => void,
): Promise<import('./types.ts').ModelResponse> {
  let last: ModelError | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await adapter.complete(req);
    } catch (error) {
      if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
      const err = error instanceof ModelError ? error : new ModelError('transient', redactSecrets(String(error)));
      if (!err.retryable || attempt === maxRetries) throw err;
      last = err;
      onRetry(attempt + 1);
    }
  }
  throw last ?? new ModelError('transient', 'model request failed');
}
