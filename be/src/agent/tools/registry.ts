// Tool registry + runtime. Definitions are converted once at registration
// (OpenCode registry pattern); execution validates input, checks policy,
// enforces sequential/parallel rules, propagates AbortSignal/timeouts via
// the tools themselves, and emits lifecycle events. Failures are returned
// as failed results (never thrown) so an agent loop can feed them back.

import { ToolError } from './types.ts';
import type {
  InputSchema,
  ResolvedPolicy,
  ToolCall,
  ToolContext,
  ToolDef,
  ToolDefinitionInfo,
  ToolEvent,
  ToolResult,
} from './types.ts';
import { resolvePolicy } from './policy.ts';

const TOOL_NAME_RE = /^[a-z][a-z0-9_]*$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateInput(schema: InputSchema, input: unknown): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new ToolError('validation', 'tool input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!(key in schema.fields)) {
      throw new ToolError('validation', `unknown input field: ${key}`);
    }
  }
  for (const [key, field] of Object.entries(schema.fields)) {
    const value = input[key];
    if (value === undefined || value === null) {
      if (field.required) throw new ToolError('validation', `missing required field: ${key}`);
      continue;
    }
    switch (field.type) {
      case 'string':
        if (typeof value !== 'string') throw new ToolError('validation', `field ${key} must be a string`);
        if (field.enum && !field.enum.includes(value)) {
          throw new ToolError('validation', `field ${key} must be one of: ${field.enum.join(', ')}`);
        }
        break;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new ToolError('validation', `field ${key} must be a finite number`);
        }
        if (field.integer && !Number.isInteger(value)) {
          throw new ToolError('validation', `field ${key} must be an integer`);
        }
        if (field.min !== undefined && value < field.min) {
          throw new ToolError('validation', `field ${key} must be >= ${field.min}`);
        }
        if (field.max !== undefined && value > field.max) {
          throw new ToolError('validation', `field ${key} must be <= ${field.max}`);
        }
        break;
      case 'boolean':
        if (typeof value !== 'boolean') throw new ToolError('validation', `field ${key} must be a boolean`);
        break;
      case 'string[]':
        if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
          throw new ToolError('validation', `field ${key} must be an array of strings`);
        }
        break;
    }
  }
  return input;
}

function errorInfo(error: unknown): { code: import('./types.ts').ToolErrorCode; message: string } {
  if (error instanceof ToolError) return { code: error.code, message: error.message };
  return { code: 'tool_error', message: error instanceof Error ? error.message : String(error) };
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();

  register(def: ToolDef): void {
    if (!TOOL_NAME_RE.test(def.name)) {
      throw new Error(`invalid tool name: ${def.name}`);
    }
    if (this.tools.has(def.name)) {
      throw new Error(`tool already registered: ${def.name}`);
    }
    this.tools.set(def.name, def);
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name);
  }

  /** Snapshot of definitions for prompts/UI; schemas are frozen at registration. */
  list(): ToolDefinitionInfo[] {
    return [...this.tools.values()]
      .map((t) => ({
        name: t.name,
        description: t.description,
        sideEffect: t.sideEffect,
        concurrency: t.concurrency,
        input: t.input,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async execute(ctx: ToolContext, call: ToolCall): Promise<ToolResult> {
    const started = Date.now();
    const emit = async (event: ToolEvent): Promise<void> => {
      try {
        await ctx.onToolEvent?.(event);
      } catch { /* observers must not break tool execution */ }
    };
    const def = this.tools.get(call.name);
    if (!def) {
      const message = `unknown tool: ${call.name}`;
      await emit({ type: 'tool.failed', name: call.name, id: call.id, round: ctx.round, error: message });
      return { id: call.id, name: call.name, ok: false, durationMs: Date.now() - started, output: '', error: { code: 'unknown_tool', message } };
    }

    await emit({ type: 'tool.started', name: def.name, id: call.id, round: ctx.round });

    const finishError = async (error: unknown): Promise<ToolResult> => {
      const info = errorInfo(error);
      await emit({ type: 'tool.failed', name: def.name, id: call.id, round: ctx.round, durationMs: Date.now() - started, error: info.message });
      return {
        id: call.id, name: def.name, ok: false, durationMs: Date.now() - started,
        output: '', error: info,
        cancelled: info.code === 'cancelled',
      };
    };

    try {
      if (ctx.signal?.aborted) {
        return await finishError(new ToolError('cancelled', 'run cancelled'));
      }
      const input = validateInput(def.input, call.input);
      const policy: ResolvedPolicy = ctx.policyResolved ?? (await resolvePolicy(ctx.repo, ctx.policy));
      const toolCtx: ToolContext = { ...ctx, policyResolved: policy };
      const maxOut = policy.maxOutputChars;
      const out = await def.execute(toolCtx, input);
      const output = out.output.length > maxOut ? `${out.output.slice(0, maxOut)}\n[truncated]` : out.output;
      if (out.cancelled) {
        return await finishError(new ToolError('cancelled', 'run cancelled'));
      }
      if (out.timedOut) {
        const info = { code: 'timeout' as const, message: `tool timed out: ${def.name}` };
        await emit({ type: 'tool.failed', name: def.name, id: call.id, round: ctx.round, durationMs: Date.now() - started, error: info.message });
        return { id: call.id, name: def.name, ok: false, durationMs: Date.now() - started, output, data: out.data, error: info, timedOut: true };
      }
      const durationMs = Date.now() - started;
      await emit({ type: 'tool.completed', name: def.name, id: call.id, round: ctx.round, durationMs });
      return { id: call.id, name: def.name, ok: true, durationMs, output, data: out.data };
    } catch (error) {
      return await finishError(error);
    }
  }

  /**
   * Sequential/parallel batch rule: parallel-safe tools may run together;
   * a sequential tool is a barrier — pending parallels settle first, then it
   * runs alone. Results always preserve call order.
   */
  async executeBatch(ctx: ToolContext, calls: readonly ToolCall[]): Promise<ToolResult[]> {
    const results: ToolResult[] = new Array(calls.length) as ToolResult[];
    let pending: Promise<void>[] = [];
    const flush = async (): Promise<void> => {
      const waiting = pending;
      pending = [];
      await Promise.all(waiting);
    };
    for (let i = 0; i < calls.length; i += 1) {
      const call = calls[i] as ToolCall;
      const def = this.tools.get(call.name);
      if (def && def.concurrency === 'parallel') {
        pending.push(this.execute(ctx, call).then((r) => { results[i] = r; }));
      } else {
        await flush();
        results[i] = await this.execute(ctx, call);
      }
    }
    await flush();
    return results;
  }
}

/** A registry bound to one run's context (repo, test command, gates, signal). */
export class ToolRuntime {
  readonly registry: ToolRegistry;
  private readonly base: ToolContext;
  private policyPromise: Promise<ResolvedPolicy> | null = null;

  constructor(registry: ToolRegistry, base: ToolContext) {
    this.registry = registry;
    this.base = base;
  }

  private async ctx(overrides?: Partial<ToolContext>): Promise<ToolContext> {
    if (overrides?.policyResolved || overrides?.policy) {
      return { ...this.base, ...overrides };
    }
    this.policyPromise ??= resolvePolicy(this.base.repo, this.base.policy);
    const policyResolved = await this.policyPromise;
    return { ...this.base, ...overrides, policyResolved };
  }

  async execute(call: ToolCall, overrides?: Partial<ToolContext>): Promise<ToolResult> {
    return this.registry.execute(await this.ctx(overrides), call);
  }

  async executeBatch(calls: readonly ToolCall[], overrides?: Partial<ToolContext>): Promise<ToolResult[]> {
    return this.registry.executeBatch(await this.ctx(overrides), calls);
  }
}
