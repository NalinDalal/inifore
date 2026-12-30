// Provider-independent model adapter contract. Provider-specific wire
// formats stay inside adapters; the core agent loop only sees these types.

import type { ToolDefinitionInfo, ToolResult } from '../tools/types.ts';

export interface ModelToolDefinition {
  name: string;
  description: string;
  /** JSON Schema object describing the tool's input object. */
  parameters: Record<string, unknown>;
}

export type ModelMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ModelToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ModelToolCall {
  id: string;
  name: string;
  /** Raw JSON object (may be invalid — loop validates before tool execution). */
  input: unknown;
}

export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type ModelFinishReason = 'tool_calls' | 'stop' | 'length' | 'content_filter' | 'unknown';

export interface ModelResponse {
  content: string | null;
  toolCalls: ModelToolCall[];
  finishReason: ModelFinishReason;
  usage?: ModelUsage;
  /** Provider model id / response id for diagnostics, never credentials. */
  model?: string;
  responseId?: string;
}

export type ModelErrorCode =
  | 'auth'
  | 'rate_limit'
  | 'transient'
  | 'invalid_response'
  | 'timeout'
  | 'cancelled'
  | 'context_overflow'
  | 'policy';

export class ModelError extends Error {
  readonly code: ModelErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  constructor(code: ModelErrorCode, message: string, opts: { retryable?: boolean; status?: number } = {}) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
    this.retryable = opts.retryable ?? (code === 'rate_limit' || code === 'transient');
    this.status = opts.status;
  }
}

export interface ModelRequest {
  model: string;
  system: string;
  messages: readonly ModelMessage[];
  tools: readonly ModelToolDefinition[];
  /** Optional cap on generated tokens / response size. */
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ModelAdapter {
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** Convert Inifore's native tool definitions to provider-neutral JSON Schema. */
export function toModelToolDefinitions(defs: readonly ToolDefinitionInfo[]): ModelToolDefinition[] {
  return defs.map((def) => {
    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    for (const [name, field] of Object.entries(def.input.fields)) {
      const prop: Record<string, unknown> = {
        type: field.type === 'string[]' ? 'array' : field.type,
      };
      if (field.type === 'string[]') prop['items'] = { type: 'string' };
      if (field.description) prop['description'] = field.description;
      if (field.enum) prop['enum'] = [...field.enum];
      if (field.min !== undefined) prop['minimum'] = field.min;
      if (field.max !== undefined) prop['maximum'] = field.max;
      properties[name] = prop;
      if (field.required) required.push(name);
    }
    return {
      name: def.name,
      description: def.description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    };
  });
}

/** Serialize a tool result to the text returned to the model (redaction applied by caller). */
export function toolResultContent(result: ToolResult, maxChars = 16_000): string {
  const base = result.ok
    ? result.output
    : `TOOL ERROR [${result.error?.code ?? 'tool_error'}]: ${result.error?.message ?? 'unknown error'}`;
  const text = base.length > maxChars ? `${base.slice(0, maxChars)}\n[truncated]` : base;
  return text || '(no output)';
}
