// Tool runtime types. Modelled on OpenCode's tool registry pattern
// (name + input schema + execute, permission checked before execution,
// normalized results) but implemented natively with zero dependencies.

import type { Impact } from '../../contract/types.ts';

export type ToolSideEffect = 'read' | 'write' | 'execute';
export type ToolConcurrency = 'parallel' | 'sequential';

export type FieldType = 'string' | 'number' | 'boolean' | 'string[]';

export interface FieldSchema {
  type: FieldType;
  required?: boolean;
  description?: string;
  /** Allowed values for string fields. */
  enum?: readonly string[];
  min?: number;
  max?: number;
  integer?: boolean;
}

export interface InputSchema {
  fields: Record<string, FieldSchema>;
}

export type ToolErrorCode =
  | 'validation'
  | 'policy'
  | 'not_found'
  | 'ambiguous'
  | 'not_git'
  | 'invalid_regex'
  | 'unknown_tool'
  | 'timeout'
  | 'cancelled'
  | 'tool_error';

/** Typed tool failure (OpenCode ToolFailure equivalent). Registry converts
 *  thrown ToolErrors into failed ToolResults so loops can feed them back. */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

export interface ToolPolicy {
  /** When false, write tools are denied entirely. Defaults to true. */
  allowWrites?: boolean;
  /**
   * Relative repo paths/prefixes writes are confined to (e.g. 'src/').
   * Undefined/null means any non-denied repo path.
   */
  allowedWritePaths?: readonly string[] | null;
  maxReadBytes?: number;
  maxSearchResults?: number;
  maxOutputChars?: number;
}

export interface ResolvedPolicy {
  repoReal: string;
  allowWrites: boolean;
  allowedWritePaths: readonly string[] | null;
  maxReadBytes: number;
  maxSearchResults: number;
  maxOutputChars: number;
}

/** Gate inputs the proof engine needs; supplied by the run, never by the agent. */
export interface GateContext {
  base: string;
  impacts: readonly Impact[];
  bodies: Readonly<Record<string, string>>;
  targetFiles?: readonly string[];
}

export interface ToolContext {
  repo: string;
  /** The single configured test command run_tests is allowed to execute. */
  testCommand: string;
  gates?: GateContext;
  timeoutMs?: number;
  quiet?: boolean;
  signal?: AbortSignal;
  round?: number;
  policy?: ToolPolicy;
  policyResolved?: ResolvedPolicy;
  onToolEvent?: ToolEventHandler;
}

export interface ToolCall {
  id?: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolExecuteOutput {
  output: string;
  data?: unknown;
  timedOut?: boolean;
  cancelled?: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  sideEffect: ToolSideEffect;
  concurrency: ToolConcurrency;
  input: InputSchema;
  execute: (ctx: ToolContext, input: Record<string, unknown>) => Promise<ToolExecuteOutput>;
}

export interface ToolDefinitionInfo {
  name: string;
  description: string;
  sideEffect: ToolSideEffect;
  concurrency: ToolConcurrency;
  input: InputSchema;
}

export interface ToolResult {
  id?: string;
  name: string;
  ok: boolean;
  durationMs: number;
  output: string;
  data?: unknown;
  error?: { code: ToolErrorCode; message: string };
  timedOut?: boolean;
  cancelled?: boolean;
}

export interface ToolEvent {
  type: 'tool.started' | 'tool.completed' | 'tool.failed';
  name: string;
  id?: string;
  round?: number;
  durationMs?: number;
  error?: string;
}

export type ToolEventHandler = (event: ToolEvent) => void | Promise<void>;
