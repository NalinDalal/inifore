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

export interface WebConfig {
  port: number;
  host: string;
  publicUrl: string;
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
  production: boolean;
}

function envString(env: Record<string, string | undefined>, name: string): string | null {
  const value = env[name];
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
    throw new Error('DRIFTLOCK_SECRET is required in production (32+ random bytes, base64 or hex)');
  }
  const privateKey = envString(env, 'GITHUB_APP_PRIVATE_KEY');
  const port = envInt(env, 'PORT', 4321);
  const host = envString(env, 'HOST') ?? '127.0.0.1';
  return {
    port,
    host,
    publicUrl: (envString(env, 'DRIFTLOCK_PUBLIC_URL') ?? `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`).replace(/\/+$/, ''),
    dataDir: resolve(envString(env, 'DRIFTLOCK_DATA_DIR') ?? '.driftlock/web'),
    secret: configuredSecret ?? randomBytes(32).toString('hex'),
    allowLocalAuth: envBool(env, 'DRIFTLOCK_ALLOW_LOCAL_AUTH'),
    allowLocalRepos: envBool(env, 'DRIFTLOCK_ALLOW_LOCAL_REPOS'),
    bootstrapToken: envString(env, 'DRIFTLOCK_BOOTSTRAP_TOKEN') ?? '',
    agentCmd: envString(env, 'DRIFTLOCK_AGENT_CMD'),
    testCmd: envString(env, 'DRIFTLOCK_TEST_CMD') ?? 'npm test',
    agentTimeoutMs: envInt(env, 'DRIFTLOCK_AGENT_TIMEOUT_MS', 10 * 60 * 1000),
    jobTimeoutMs: envInt(env, 'DRIFTLOCK_JOB_TIMEOUT_MS', 20 * 60 * 1000),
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
    production,
  };
}

/** True when remediation should be dispatched to an ephemeral runner. */
export function runnerModeEnabled(config: WebConfig): boolean {
  return config.runnerUrl !== null || config.runnerGithubRepo !== null;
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
