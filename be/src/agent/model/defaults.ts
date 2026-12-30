import type { ModelLoopLimits } from './types.ts';

export const DEFAULT_MODEL_LOOP_LIMITS: ModelLoopLimits = {
  maxTurns: 8,
  maxCallsPerTurn: 6,
  maxTotalCalls: 32,
  maxOutputTokens: 4096,
  maxContextChars: 96_000,
  requestTimeoutMs: 60_000,
  maxRetries: 2,
  maxRepeatedCallSignatures: 2,
};
