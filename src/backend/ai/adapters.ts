import { ModelError } from '../../agent/model/types.ts';
import type { ModelAdapter, ModelMessage, ModelRequest, ModelResponse, ModelToolCall, ModelUsage } from '../../agent/model/types.ts';
import { OpenAIModelAdapter } from '../../agent/model/openai.ts';
import { redactSecrets } from '../../security/redact.ts';
import type { AiProvider, ConnectionTestResult } from './types.ts';

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeText(error: unknown, secret: string | null): string {
  const raw = error instanceof Error ? error.message : String(error);
  const scrubbed = secret ? raw.split(secret).join('[REDACTED]') : raw;
  return redactSecrets(scrubbed).slice(0, 600);
}

/** Rejects plaintext key transmission except to loopback endpoints in development. */
export function allowedBaseUrl(value: string | null, fallback: string): string {
  const raw = (value ?? fallback).replace(/\/+$/, '');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('invalid provider base URL'); }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('provider base URL must use https (http is only allowed on loopback)');
  }
  if (url.username || url.password) throw new Error('provider base URL must not contain credentials');
  return raw;
}

export function defaultBaseUrl(provider: AiProvider): string {
  if (provider === 'anthropic') return 'https://api.anthropic.com/v1';
  return 'https://api.openai.com/v1';
}

export function createProviderAdapter(input: {
  provider: AiProvider;
  apiKey: string;
  model: string;
  baseUrl?: string | null;
  fetchImpl?: typeof fetch;
}): ModelAdapter {
  const baseUrl = allowedBaseUrl(input.baseUrl, defaultBaseUrl(input.provider));
  if (input.provider === 'anthropic') {
    return new AnthropicModelAdapter({ apiKey: input.apiKey, baseUrl, fetchImpl: input.fetchImpl });
  }
  return new OpenAIModelAdapter({ apiKey: input.apiKey, baseUrl, fetchImpl: input.fetchImpl });
}

interface AnthropicOptions {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  defaultTimeoutMs?: number;
}

/** Anthropic Messages API adapter implementing the same ModelAdapter contract. */
export class AnthropicModelAdapter implements ModelAdapter {
  readonly id = 'anthropic-messages';
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly defaultTimeoutMs: number;

  constructor(opts: AnthropicOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 2;
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxOutputTokens ?? 4096,
      system: req.system,
      messages: toAnthropicMessages(req.messages),
    };
    if (req.tools.length > 0) {
      body['tools'] = req.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }));
    }

    let lastError: ModelError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? this.defaultTimeoutMs);
      const onAbort = () => controller.abort();
      req.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/messages`, {
          method: 'POST',
          headers: {
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        if (!res.ok) {
          const errText = safeText(await res.text().catch(() => ''), this.apiKey);
          let code: ModelError['code'] = 'transient';
          if (res.status === 401 || res.status === 403) code = 'auth';
          else if (res.status === 429) code = 'rate_limit';
          else if (res.status >= 400 && res.status < 500) code = 'policy';
          const err = new ModelError(code, `Anthropic HTTP ${res.status}: ${errText}`, {
            status: res.status,
            retryable: res.status === 429 || res.status >= 500,
          });
          if (err.retryable && attempt < this.maxRetries) { lastError = err; continue; }
          throw err;
        }
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
          throw new ModelError('invalid_response', 'model response exceeded maximum size');
        }
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { throw new ModelError('invalid_response', 'model response was not valid JSON'); }
        if (!isRecord(parsed)) throw new ModelError('invalid_response', 'model response was not an object');
        return parseAnthropicResponse(parsed);
      } catch (error) {
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        if (error instanceof ModelError) {
          if (error.retryable && attempt < this.maxRetries) { lastError = error; continue; }
          throw error;
        }
        if (req.signal?.aborted) throw new ModelError('cancelled', 'model request cancelled');
        const msg = safeText(error, this.apiKey);
        if (/abort|timeout/i.test(msg)) {
          const err = new ModelError('timeout', `model request timed out after ${req.timeoutMs ?? this.defaultTimeoutMs}ms`, { retryable: true });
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

function toAnthropicMessages(messages: readonly ModelMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') continue;
    if (msg.role === 'user') out.push({ role: 'user', content: msg.content });
    else if (msg.role === 'tool') {
      out.push({
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: msg.toolCallId, content: redactSecrets(msg.content) }],
      });
    } else {
      const content: Record<string, unknown>[] = [];
      if (msg.content) content.push({ type: 'text', text: msg.content });
      for (const call of msg.toolCalls ?? []) {
        content.push({ type: 'tool_use', id: call.id, name: call.name, input: isRecord(call.input) ? call.input : {} });
      }
      out.push({ role: 'assistant', content: content.length > 0 ? content : '' });
    }
  }
  return out;
}

function parseAnthropicResponse(raw: Record<string, unknown>): ModelResponse {
  const blocks = Array.isArray(raw['content']) ? raw['content'] : [];
  let content = '';
  const toolCalls: ModelToolCall[] = [];
  for (const item of blocks) {
    if (!isRecord(item)) continue;
    if (item['type'] === 'text' && typeof item['text'] === 'string') content += item['text'];
    if (item['type'] === 'tool_use' && typeof item['id'] === 'string' && typeof item['name'] === 'string') {
      toolCalls.push({ id: item['id'], name: item['name'], input: item['input'] });
    }
  }
  const stop = typeof raw['stop_reason'] === 'string' ? raw['stop_reason'] : null;
  const finishReason: ModelResponse['finishReason'] = toolCalls.length > 0 ? 'tool_calls'
    : stop === 'end_turn' ? 'stop'
    : stop === 'max_tokens' ? 'length'
    : stop === 'refusal' ? 'content_filter'
    : 'unknown';
  let usage: ModelUsage | undefined;
  if (isRecord(raw['usage'])) {
    const u = raw['usage'];
    const inputTokens = typeof u['input_tokens'] === 'number' ? u['input_tokens'] : undefined;
    const outputTokens = typeof u['output_tokens'] === 'number' ? u['output_tokens'] : undefined;
    usage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined,
    };
  }
  return {
    content: content.length > 0 ? content : null,
    toolCalls,
    finishReason,
    usage,
    model: typeof raw['model'] === 'string' ? raw['model'] : undefined,
    responseId: typeof raw['id'] === 'string' ? raw['id'] : undefined,
  };
}

/** Wraps any adapter so every completion records token usage. */
export class UsageRecordingAdapter implements ModelAdapter {
  readonly id: string;
  private readonly inner: ModelAdapter;
  private readonly onUsage: (usage: ModelUsage | undefined) => void | Promise<void>;
  constructor(inner: ModelAdapter, onUsage: (usage: ModelUsage | undefined) => void | Promise<void>) {
    this.inner = inner;
    this.onUsage = onUsage;
    this.id = inner.id;
  }
  async complete(req: ModelRequest): Promise<ModelResponse> {
    const res = await this.inner.complete(req);
    await this.onUsage(res.usage);
    return res;
  }
}

/** Server-side credential verification. Never returns or echoes the key. */
export async function testProviderConnection(input: {
  provider: AiProvider;
  apiKey: string;
  baseUrl?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<ConnectionTestResult> {
  const baseUrl = allowedBaseUrl(input.baseUrl, defaultBaseUrl(input.provider));
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const headers: Record<string, string> = input.provider === 'anthropic'
      ? { 'x-api-key': input.apiKey, 'anthropic-version': '2023-06-01' }
      : { 'Authorization': `Bearer ${input.apiKey}` };
    const res = await fetchImpl(`${baseUrl}/models`, { headers, signal: controller.signal });
    const body = res.ok ? '' : safeText(await res.text().catch(() => ''), input.apiKey);
    if (!res.ok) {
      return { ok: false, message: safeText(`provider returned HTTP ${res.status}: ${body}`, input.apiKey), status: res.status };
    }
    return { ok: true, message: 'Connection verified with the provider.', status: res.status };
  } catch (error) {
    return {
      ok: false,
      message: safeText(error instanceof Error ? `Connection failed: ${error.message}` : 'Connection failed', input.apiKey),
      status: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
