/**
 * Response shapes returned by the Inifore backend (`/api/v1/*` and `/api/ai/*`).
 *
 * These mirror the DTOs built by the backend's API layer and route modules;
 * they describe what the client may read, never what it may write back.
 */

/** Payload of `GET /api/v1/healthz`. */
export interface Health {
  ok: boolean;
  service: string;
  apiVersion: number;
  githubApp: boolean;
  managedAiReady: boolean;
  localAuthEnabled: boolean;
  localReposEnabled: boolean;
}

/** The signed-in account. */
export interface User {
  id: string;
  login: string;
  name?: string | null;
  avatarUrl?: string | null;
}

/** Payload of `GET /api/v1/auth/me`. */
export interface MeResponse {
  user: User;
  via: string;
  csrfToken: string | null;
}

/** Payload of `POST /api/v1/auth/local`. */
export interface LocalLoginResponse {
  ok: boolean;
  user: User;
}

/** A connected repository as rendered by every list. */
export interface RepoDto {
  id: string;
  fullName: string;
  source: string;
  defaultBranch: string;
  monitoring: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  providers: string[];
  sources: number;
  changes: number;
  breaking: number;
}

/** One detected provider change. */
export interface DriftListItem {
  id: string;
  provider: string;
  severity: string;
  detectedAt: string;
  sourceKind: string;
  headline: string;
  changeLine: string;
  classification: string | null;
  investigationStatus: string | null;
  remediationStatus: string | null;
  hasPr: boolean;
  impactCount: number;
  repoId: string;
  repoFullName: string;
}

/** A background job as shown in activity lists and job banners. */
export interface JobDto {
  id: string;
  type: string;
  status: string;
  progress: number;
  message: string;
  error: string | null;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
}

/** Server-side automation settings. */
export interface Automation {
  autoSyncMs: number;
  autopilot: boolean;
  localReposEnabled: boolean;
}

/** Payload of `GET /api/v1/dashboard`. */
export interface DashboardResponse {
  counts: {
    changes: number;
    breaking: number;
    proposedFixes: number;
    openPullRequests: number;
    needsAttention: number;
    repositories: number;
    providers: number;
  };
  repos: RepoDto[];
  attention: DriftListItem[];
  provenFixes: DriftListItem[];
  jobs: JobDto[];
  agentConfigured: boolean;
  githubReady: boolean;
  automation: Automation;
}

/** Payload of `GET /api/v1/repos`. */
export interface ReposResponse {
  repos: RepoDto[];
}

/** A repository the GitHub App installation could offer. */
export interface AvailableRepo {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

/** A GitHub installation visible to the signed-in user. */
export interface InstallationSummary {
  id: number;
  accountLogin: string;
}

/** Payload of `GET /api/v1/repos/available`. */
export interface AvailableResponse {
  installations: InstallationSummary[];
  repos: AvailableRepo[];
  githubReady: boolean;
  signInRequired: boolean;
  error?: string | null;
}

/** Sanitised per-repository settings (secrets are presence flags only). */
export interface RepoSettings {
  testCmd: string | null;
  agentProvider: string | null;
  agentModel: string | null;
  agentTimeoutMs: number | null;
  maxRounds: number | null;
  providerOverride: string | null;
  hasAgentCmd: boolean;
  hasAgentApiKey: boolean;
}

/** A provider source watched for a repository. */
export interface SourceDto {
  id: string;
  provider: string;
  kind: string;
  label: string;
  url: string;
  origin: string;
}

/** Summary of what discovery found in the codebase. */
export interface DiscoverySummary {
  providers: string[];
  selected: Array<{
    provider: string;
    kind: string;
    label: string;
    resolution: string;
    origin: string;
    url: string;
    version: string | null;
  }>;
  unresolved: Array<{ provider: string; reason: string }>;
  warnings: string[];
}

/** Payload of `GET /api/v1/repos/:id`. */
export interface RepoDetailResponse {
  repo: RepoDto & { settings: RepoSettings };
  settings: RepoSettings;
  sources: SourceDto[];
  discovery: DiscoverySummary | null;
  activeJob: JobSummary | null;
  recentChanges: DriftListItem[];
}

/** The subset of a job embedded in detail payloads. */
export interface JobSummary {
  id: string;
  type: string;
  status: string;
  progress: number;
  message: string;
}

/** Payload of `GET /api/v1/changes?filter=…`. */
export interface ChangesResponse {
  filter: string;
  items: DriftListItem[];
}

/** One code reference matched against the changed field. */
export interface ImpactDto {
  file: string;
  line: number;
  field: string;
  confidence: string;
  snippet: string;
}

/** A proof gate result attached to a remediation. */
export interface GateDto {
  name: string;
  passed: boolean;
  detail: string;
}

/** Payload of `GET /api/v1/changes/:id`. */
export interface ChangeDetailResponse {
  drift: DriftListItem;
  repo: RepoDto;
  deterministic: { impacts: ImpactDto[] };
  agentConfigured: boolean;
  activeJob: JobSummary | null;
  ai: {
    investigation: {
      status: string;
      classification: string;
      confidence: string;
      summary: string;
    } | null;
  };
  remediation: {
    status: string;
    proven: boolean;
    gates: GateDto[];
    changedFiles: string[];
    integrityPreserved: boolean;
    diff: string;
    error: string | null;
  } | null;
  pullRequest: {
    id: string;
    status: string;
    state: string;
    url: string;
    number: number | null;
    branch: string;
    title: string;
  } | null;
}

/** Payload of `GET /api/v1/pulls`. */
export interface PullDto {
  id: string;
  number: number | null;
  url: string;
  title: string;
  branch: string;
  status: string;
  state: string;
  error: string | null;
  updatedAt: string;
  repoId: string;
  repoFullName: string;
  driftId: string;
  summary: string;
}

/** Payload of `GET /api/v1/pulls`. */
export interface PullsResponse {
  pulls: PullDto[];
}

/** A saved AI credential (never carries the secret itself). */
export interface CredentialDto {
  id: string;
  provider: string;
  model: string;
  repoId: string | null;
  lastTestStatus: string | null;
}

/** An API key row for scripts and CLI clients. */
export interface ApiKeyDto {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  revokedAt: string | null;
}

/** Managed-AI usage counters for today. */
export interface UsageDto {
  runs: number;
  totalTokens: number;
  estimatedCostUsd: number;
  failures: number;
  limits: { dailyRunLimit: number | null } | null;
}

/** Payload of `GET /api/v1/settings`. */
export interface SettingsResponse {
  githubReady: boolean;
  agentConfigured: boolean;
  ai: {
    mode: string;
    managedReady: boolean;
    managedModel: string | null;
    credentials: CredentialDto[];
    usage: UsageDto;
  };
  apiKeys: ApiKeyDto[];
  automation: Automation;
  agent: {
    canEdit: boolean;
    hasOverride: boolean;
    serverConfigured: boolean;
  };
}

/** Payload of `GET /api/v1/jobs/:id`. */
export interface JobResponse extends JobDto {
  result: unknown;
}

/** One endpoint hit returned by the repository endpoint search. */
export interface EndpointHit {
  provider: string | null;
  target: string | null;
  pattern: string;
  file: string;
  line: number;
  snippet: string;
  detail: string;
}

/** Payload of `GET /api/v1/repos/:id/endpoints`. */
export interface EndpointsResponse {
  q: string;
  total: number;
  results: EndpointHit[];
}

/** Payload returned after connecting a repository. */
export interface ConnectResponse {
  repoId: string;
  existed: boolean;
}

/** Response of the job-enqueuing action endpoints. */
export interface ActionResponse {
  jobId?: string;
  existing?: boolean;
  pullRequest?: ChangeDetailResponse['pullRequest'];
}
