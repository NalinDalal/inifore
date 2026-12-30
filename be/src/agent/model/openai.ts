// OpenAI Chat Completions adapter using native fetch (zero dependencies).
// Docs: https://platform.openai.com/docs/api-reference/chat/create
// API key comes from OPENAI_API_KEY (or an explicit injectable option).
// No key is ever stored in responses, events, logs, or errors.

import { ModelError } from './types.ts';
import type {
  ModelAdapter,
  ModelFinishReason,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ModelToolCall,
} from './types.ts';
import { redactSecrets } from '../../security/redact.ts';

export interface OpenAIModelOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  maxResponseBytes?: number;
  defaultTimeoutMs?: number;
  maxRetries?: number;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const TRANSIENT_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function safe(error: unknown, secret: string | null): string {
  // Strip known key and anything resembling a key/token before surfacing.
  let text = error instanceof Error ? error.message : String(error);
  if (secret) text = text.split(secret).join('[REDACTED]');
  return redactSecrets(text);
}

function wireMessages(req: ModelRequest): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (req.system) out.push({ role: 'system', content: req.system });
  for (const m of req.messages) {
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
    } else if (m.role === 'assistant') {
      // Cloudflare Workers AI (gpt-oss-20b, granite-4.0-h-micro) rejects
      // content:null on assistant tool-call messages; empty string works on
      // both OpenAI and Cloudflare.
      const msg: Record<string, unknown> = { role: 'assistant', content: m.content ?? '' };
      if (m.toolCalls && m.toolCalls.length > 0) {
        msg['tool_calls'] = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: typeof tc.input === 'string' ? tc.input : JSON.stringify(tc.input ?? {}) },
        }));
      }
      out.push(msg);
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}

function parseResponse(raw: unknown): ModelResponse {
  if (!raw || typeof raw !== 'object') {
    throw new ModelError('invalid_response', 'OpenAI response was not an object');
  }
  const obj = raw as Record<string, unknown>;
  const choices = obj['choices'];
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ModelError('invalid_response', 'OpenAI response had no choices');
  }
  const first = choices[0];
  if (!first || typeof first !== 'object') {
    throw new ModelError('invalid_response', 'OpenAI response choice was not an object');
  }
  const choice = first as Record<string, unknown>;
  const message = choice['message'];
  if (!message || typeof message !== 'object') {
    throw new ModelError('invalid_response', 'OpenAI response had no message');
  }
  const msg = message as Record<string, unknown>;
  const content = typeof msg['content'] === 'string' ? msg['content'] : null;
  const toolCalls: ModelToolCall[] = [];
  const rawCalls = msg['tool_calls'];
  if (rawCalls !== undefined && rawCalls !== null) {
    if (!Array.isArray(rawCalls)) throw new ModelError('invalid_response', 'OpenAI tool_calls was not an array');
    for (const item of rawCalls) {
      if (!item || typeof item !== 'object') throw new ModelError('invalid_response', 'invalid tool call entry');
      const call = item as Record<string, unknown>;
      const id = typeof call['id'] === 'string' && call['id'].length > 0 ? call['id'] : null;
      const fn = call['function'];
      if (!id || !fn || typeof fn !== 'object') throw new ModelError('invalid_response', 'invalid tool call shape');
      const f = fn as Record<string, unknown>;
      if (typeof f['name'] !== 'string') throw new ModelError('invalid_response', 'tool call missing function name');
      let input: unknown;
      const args = f['arguments'];
      if (typeof args === 'string') {
        try {
          input = args.trim() === '' ? {} : JSON.parse(args);
        } catch {
          // Keep raw string so the agent loop reports a structured validation error.
          input = args;
        }
      } else {
        input = args ?? {};
      }
      toolCalls.push({ id, name: f['name'] as string, input });
    }
  }
  const finishRaw = typeof choice['finish_reason'] === 'string' ? choice['finish_reason'] : 'unknown';
  const finishReason: ModelFinishReason =
    finishRaw === 'tool_calls' || finishRaw === 'stop' || finishRaw === 'length' || finishRaw === 'content_filter'
      ? finishRaw
      : 'unknown';
  const usageRaw = obj['usage'];
  let usage: ModelResponse['usage'];
  if (usageRaw && typeof usageRaw === 'object') {
    const u = usageRaw as Record<string, unknown>;
    usage = {
      inputTokens: typeof u['prompt_tokens'] === 'number' ? u['prompt_tokens'] : undefined,
      outputTokens: typeof u['completion_tokens'] === 'number' ? u['completion_tokens'] : undefined,
      totalTokens: typeof u['total_tokens'] === 'number' ? u['total_tokens'] : undefined,
    };
  }
  const model = typeof obj['model'] === 'string' ? obj['model'] : undefined;
  const responseId = typeof obj['id'] === 'string' ? obj['id'] : undefined;
  return { content, toolCalls, finishReason, usage, model, responseId };
}

export class OpenAIModelAdapter implements ModelAdapter {
  readonly id = 'openai-chat-completions';
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxResponseBytes: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxRetries: number;

  constructor(opts: OpenAIModelOptions = {}) {
    this.apiKey = opts.apiKey ?? process.env['OPENAI_API_KEY'] ?? null;
    this.baseUrl = (opts.baseUrl ?? process.env['OPENAI_BASE_URL'] ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? 2;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
    if (!this.apiKey) {
      throw new ModelError('auth', 'OPENAI_API_KEY is not set');
    }
    const body: Record<string, unknown> = {
      model: req.model,
      messages: wireMessages(req),
      parallel_tool_calls: true,
    };
    if (req.tools.length > 0) {
      body['tools'] = req.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      body['tool_choice'] = 'auto';
    }
    if (req.maxOutputTokens !== undefined) body['max_completion_tokens'] = req.maxOutputTokens;

    const timeoutMs = req.timeoutMs ?? this.defaultTimeoutMs;
    let lastError: ModelError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onAbort = () => controller.abort();
      req.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        if (!res.ok) {
          let errText = (await res.text().catch(() => '')).slice(0, 1000);
          if (this.apiKey) errText = errText.split(this.apiKey).join('[REDACTED]');
          errText = redactSecrets(errText);
          let code: ModelError['code'] = 'transient';
          if (res.status === 401 || res.status === 403) code = 'auth';
          else if (res.status === 429) code = 'rate_limit';
          else if (res.status === 400 && /context|length/i.test(errText)) code = 'context_overflow';
          else if (res.status >= 400 && res.status < 500) code = 'policy';
          const err = new ModelError(code, `OpenAI HTTP ${res.status}: ${errText}`, {
            status: res.status,
            retryable: TRANSIENT_STATUSES.has(res.status) || code === 'context_overflow' ? code !== 'context_overflow' : false,
          });
          if (err.retryable && attempt < this.maxRetries) { lastError = err; continue; }
          throw err;
        }
        // Bound response size to avoid unbounded memory use.
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > this.maxResponseBytes) {
          throw new ModelError('invalid_response', 'model response exceeded maximum size');
        }
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new ModelError('invalid_response', 'model response was not valid JSON');
        }
        return parseResponse(json);
      } catch (error) {
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        if (error instanceof ModelError) {
          if (error.retryable && attempt < this.maxRetries) { lastError = error; continue; }
          throw error;
        }
        if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
        const msg = safe(error, this.apiKey);
        if (/abort|timeout/i.test(msg)) {
          const err = new ModelError('timeout', `model request timed out after ${timeoutMs}ms`, { retryable: true });
          if (attempt < this.maxRetries) { lastError = err; continue; }
          throw err;
        }
        const err = new ModelError('transient', `model request failed: ${msg}`, { retryable: true });
        if (attempt < this.maxRetries) { lastError = err; continue; }
        throw err;
      }
    }
    throw lastError ?? new ModelError('transient', 'model request failed');
  }
}
