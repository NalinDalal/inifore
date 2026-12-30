import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

export interface GithubConfig {
  appId: string | null;
  appSlug: string | null;
  privateKey: string | null;
  clientId: string | null;
  clientSecret: string | null;
  webhookSecret: string | null;
}

export interface ManagedAiConfig {
  /** Server-only provider credential. Never serialized to the browser or agent env. */
  apiKey: string;
  baseUrl: string;
  provider: 'openai' | 'anthropic';
  model: string;
  dailyTokenLimit: number;
  dailyRunLimit: number;
  dailyCostLimitUsd: number | null;
  costPer1kInputUsd: number;
  costPer1kOutputUsd: number;
}

export interface WebConfig {
  port: number;
  host: string;
  /** PostgreSQL connection string. Required at runtime; defaults to local Docker Compose. */
  databaseUrl: string;
  publicUrl: string;
  /** Separate frontend origin: OAuth redirect target and the only browser CORS origin allowed. */
  frontendUrl: string;
  dataDir: string;
  /** Encrypts OAuth tokens at rest. Never sent to the browser. */
  secret: string;
  /** Enables the "continue locally" login used for local development only. */
  allowLocalAuth: boolean;
  /** Enables connecting a repository that already exists on this machine. */
  allowLocalRepos: boolean;
  /** One-shot token for scripted acceptance runs. Empty means disabled. */
  bootstrapToken: string;
  /** External agent command. DriftLock never calls an LLM itself. */
  agentCmd: string | null;
  testCmd: string;
  agentTimeoutMs: number;
  jobTimeoutMs: number;
  /** Upper bound for the whole SIGTERM/SIGINT shutdown sequence (ms). */
  shutdownTimeoutMs: number;
  /** HTTP endpoint that accepts signed runner jobs (self-hosted/pool runner). */
  runnerUrl: string | null;
  /** `owner/repo` whose workflow handles jobs via repository_dispatch (GitHub/Blacksmith). */
  runnerGithubRepo: string | null;
  /** Poll interval for auto-sync (ms). 0 disables scheduler. */
  autoSyncMs: number;
  /** When true, chain investigate/remediate/PR after detected changes. */
  autopilot: boolean;
  /** UNSAFE experimental mode: trust agent self-proof over deterministic gates. */
  trustAgentProof: boolean;
  /** Proof mode: deterministic (default), agent_driven, agent_attested_unsafe. */
  proofMode: 'deterministic' | 'agent_driven' | 'agent_attested_unsafe';
  github: GithubConfig;
  /** DriftLock-managed AI infrastructure; null when no provider credential is configured. */
  managedAi: ManagedAiConfig | null;
  production: boolean;
}

function envString(env: Record<string, string | undefined>, name: string): string | null {
  // INIFORE_* is the current prefix; DRIFTLOCK_* remains accepted for existing deployments.
  const aliased = name.startsWith('DRIFTLOCK_') ? `INIFORE_${name.slice('DRIFTLOCK_'.length)}` : null;
  const value = (aliased !== null && env[aliased] !== undefined ? env[aliased] : undefined) ?? env[name];
  return value === undefined || value.trim().length === 0 ? null : value.trim();
}

function envInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = envString(env, name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function envBool(env: Record<string, string | undefined>, name: string): boolean {
  const raw = envString(env, name);
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/**
 * Reads configuration once. A missing secret is fatal in production and
 * generated per-process in development so nothing sensitive ships in a repo.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): WebConfig {
  const production = env.NODE_ENV === 'production';
  const configuredSecret = envString(env, 'DRIFTLOCK_SECRET');
  if (!configuredSecret && production) {
    throw new Error('INIFORE_SECRET is required in production (32+ random bytes, base64 or hex; legacy DRIFTLOCK_SECRET also accepted)');
  }
  const privateKey = envString(env, 'GITHUB_APP_PRIVATE_KEY');
  const managedApiKey = envString(env, 'DRIFTLOCK_MANAGED_AI_API_KEY');
  const managedProvider = envString(env, 'DRIFTLOCK_MANAGED_AI_PROVIDER') === 'anthropic' ? 'anthropic' as const : 'openai' as const;
  const managedBaseUrl = envString(env, 'DRIFTLOCK_MANAGED_AI_BASE_URL')
    ?? (managedProvider === 'anthropic' ? 'https://api.anthropic.com/v1' : 'https://api.openai.com/v1');
  const managedModel = envString(env, 'DRIFTLOCK_MANAGED_AI_MODEL')
    ?? (managedProvider === 'anthropic' ? 'claude-3-5-haiku-latest' : 'gpt-4o-mini');
  const costLimitRaw = envString(env, 'DRIFTLOCK_MANAGED_AI_DAILY_COST_USD');
  const costLimit = costLimitRaw === null ? null : Number(costLimitRaw);
  const managedAi: ManagedAiConfig | null = managedApiKey === null ? null : {
    apiKey: managedApiKey,
    provider: managedProvider,
    baseUrl: managedBaseUrl,
    model: managedModel,
    dailyTokenLimit: envInt(env, 'DRIFTLOCK_MANAGED_AI_DAILY_TOKEN_LIMIT', 500_000),
    dailyRunLimit: envInt(env, 'DRIFTLOCK_MANAGED_AI_DAILY_RUN_LIMIT', 50),
    dailyCostLimitUsd: costLimit !== null && Number.isFinite(costLimit) && costLimit > 0 ? costLimit : null,
    costPer1kInputUsd: Number(envString(env, 'DRIFTLOCK_MANAGED_AI_COST_PER_1K_INPUT_USD') ?? '0'),
    costPer1kOutputUsd: Number(envString(env, 'DRIFTLOCK_MANAGED_AI_COST_PER_1K_OUTPUT_USD') ?? '0'),
  };
  const port = envInt(env, 'PORT', 3000);
  const host = envString(env, 'HOST') ?? '127.0.0.1';
  return {
    port,
    host,
    databaseUrl: envString(env, 'DATABASE_URL') ?? 'postgres://inifore:inifore@127.0.0.1:5432/inifore',
    publicUrl: (envString(env, 'DRIFTLOCK_PUBLIC_URL') ?? `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`).replace(/\/+$/, ''),
    frontendUrl: (envString(env, 'INIFORE_FRONTEND_URL') ?? 'http://127.0.0.1:5173').replace(/\/+$/, ''),
    dataDir: resolve(envString(env, 'DRIFTLOCK_DATA_DIR') ?? '.inifore/web'),
    secret: configuredSecret ?? randomBytes(32).toString('hex'),
    // Development switches must never be enabled in a production deployment.
    allowLocalAuth: !production && envBool(env, 'DRIFTLOCK_ALLOW_LOCAL_AUTH'),
    allowLocalRepos: !production && envBool(env, 'DRIFTLOCK_ALLOW_LOCAL_REPOS'),
    bootstrapToken: envString(env, 'DRIFTLOCK_BOOTSTRAP_TOKEN') ?? '',
    agentCmd: envString(env, 'DRIFTLOCK_AGENT_CMD'),
    testCmd: envString(env, 'DRIFTLOCK_TEST_CMD') ?? 'npm test',
    agentTimeoutMs: envInt(env, 'DRIFTLOCK_AGENT_TIMEOUT_MS', 10 * 60 * 1000),
    jobTimeoutMs: envInt(env, 'DRIFTLOCK_JOB_TIMEOUT_MS', 20 * 60 * 1000),
    // Shutdown must always terminate; the bound is enforced by main.ts.
    shutdownTimeoutMs: envInt(env, 'DRIFTLOCK_SHUTDOWN_TIMEOUT_MS', 10_000),
    runnerUrl: envString(env, 'DRIFTLOCK_RUNNER_URL'),
    runnerGithubRepo: envString(env, 'DRIFTLOCK_RUNNER_GITHUB_REPO'),
    autoSyncMs: envInt(env, 'DRIFTLOCK_AUTO_SYNC_MS', 0),
    autopilot: envBool(env, 'DRIFTLOCK_AUTOPILOT'),
    trustAgentProof: envBool(env, 'DRIFTLOCK_TRUST_AGENT_PROOF'),
    proofMode: ((): 'deterministic' | 'agent_driven' | 'agent_attested_unsafe' => {
      const v = envString(env, 'DRIFTLOCK_PROOF_MODE');
      if (v === 'agent_driven' || v === 'agent_attested_unsafe') return v;
      return envBool(env, 'DRIFTLOCK_TRUST_AGENT_PROOF') ? 'agent_attested_unsafe' : 'deterministic';
    })(),
    github: {
      appId: envString(env, 'GITHUB_APP_ID'),
      appSlug: envString(env, 'GITHUB_APP_SLUG'),
      privateKey: privateKey === null ? null : privateKey.replace(/\\n/g, '\n'),
      clientId: envString(env, 'GITHUB_CLIENT_ID'),
      clientSecret: envString(env, 'GITHUB_CLIENT_SECRET'),
      webhookSecret: envString(env, 'GITHUB_WEBHOOK_SECRET'),
    },
    managedAi,
    production,
  };
}

/** True when remediation should be dispatched to an ephemeral runner. */
export function runnerModeEnabled(config: WebConfig): boolean {
  return config.runnerUrl !== null || config.runnerGithubRepo !== null;
}

export function managedAiReady(config: WebConfig): boolean {
  return config.managedAi !== null && config.managedAi.apiKey.length > 0;
}

export function githubAppReady(config: WebConfig): boolean {
  return Boolean(
    config.github.appId
    && config.github.appSlug
    && config.github.privateKey
    && config.github.clientId
    && config.github.clientSecret,
  );
}

export function githubMissingSetting(config: WebConfig): string[] {
  const missing: string[] = [];
  if (!config.github.appId) missing.push('GITHUB_APP_ID');
  if (!config.github.appSlug) missing.push('GITHUB_APP_SLUG');
  if (!config.github.privateKey) missing.push('GITHUB_APP_PRIVATE_KEY');
  if (!config.github.clientId) missing.push('GITHUB_CLIENT_ID');
  if (!config.github.clientSecret) missing.push('GITHUB_CLIENT_SECRET');
  return missing;
}
