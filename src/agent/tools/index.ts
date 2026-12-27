// Native tool runtime barrel. Tools are intentionally small and
// repo-confined; the proof engine (gateRun/loop) stays the only authority
// on whether a fix is proven.

export { ToolError } from './types.ts';
export type {
  FieldSchema,
  FieldType,
  GateContext,
  InputSchema,
  ResolvedPolicy,
  ToolCall,
  ToolConcurrency,
  ToolContext,
  ToolDef,
  ToolDefinitionInfo,
  ToolErrorCode,
  ToolEvent,
  ToolEventHandler,
  ToolExecuteOutput,
  ToolPolicy,
  ToolResult,
  ToolSideEffect,
} from './types.ts';
export { ToolRegistry, ToolRuntime, validateInput } from './registry.ts';
export { confinePath, resolvePolicy } from './policy.ts';
export { unifiedDiff } from './diff.ts';
export { DEFAULT_TOOLS } from './tools.ts';

import { ToolRegistry, ToolRuntime } from './registry.ts';
import { DEFAULT_TOOLS } from './tools.ts';
import type { ToolContext } from './types.ts';

export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of DEFAULT_TOOLS) registry.register(tool);
  return registry;
}

export function createToolRuntime(ctx: ToolContext): ToolRuntime {
  return new ToolRuntime(createToolRegistry(), ctx);
}
