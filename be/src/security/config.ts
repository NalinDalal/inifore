/**                                                                                                                                                                        
 * DriftLock Security Configuration.                                                                                                                                       \n\n * P0 controls for agent execution environment hardening.                                                                                                                 \n * These controls must be implemented before any production exposure.                                                                                                       \n */                                                                                                                                                                       
                                                                                                                                                                       
// Environment allowlist: only these env vars are permitted to reach the agent subprocess
export const ENV_ALLOWLIST = new Set<string>([
  // Essential runtime variables
  'FORCE_COLOR',
  'NODE_ENV',
  'CI',
  // Agent configuration (already separated via DRIFTLOCK_AGENT_CMD)
  'INIFORE_AGENT_CMD',
  'DRIFTLOCK_AGENT_CMD',
  'INIFORE_AGENT_TIMEOUT_MS',
  'DRIFTLOCK_AGENT_TIMEOUT_MS',
  'INIFORE_AGENT_MAX_ROUNDS',
  'DRIFTLOCK_AGENT_MAX_ROUNDS',
  // Detection/runtime variables (safe to expose)
  'NODE_OPTIONS',
  'NEXT_PUBLIC_',
]);

/** Checks whether an environment variable is allowed to reach the agent subprocess. */
export function isEnvAllowed(varName: string): boolean {
  // Always allow variables in the allowlist
  if (ENV_ALLOWLIST.has(varName)) {
    return true;
  }
  // Block any variable that could contain credentials, tokens, or secrets
  const blockedPrefixes = [
    'AWS_',
    'GOOGLE_',
    'OPENAI_',
    'ANTHROPIC_',
    'TOKEN',
    'KEY',
    'SECRET',
    'PASSWORD',
    'API_KEY',
    'PRIVATE_KEY',
    'INIFORE_SECRET',
    'INIFORE_MANAGED_AI_',
    'DRIFTLOCK_SECRET',
    'DRIFTLOCK_MANAGED_AI_',
    'GITHUB_',
    'ACCESS_TOKEN',
    'REFRESH_TOKEN',
    'SESSION',
    'COOKIE',
    'NODE_TEST_CONTEXT',
  ];
  const upper = varName.toUpperCase();
  return !blockedPrefixes.some((prefix) => upper.startsWith(prefix));
}

/** Strips disallowed environment variables from process.env, returning a sanitized copy. */
export function sanitizeEnv(overrides?: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (isEnvAllowed(key)) {
      result[key] = value;
    }
  }
  // Apply any overrides (e.g., for test environments)
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (isEnvAllowed(key)) {
        result[key] = value;
      }
    }
  }
  return result;
}
