import { createHmac, createSign } from 'node:crypto';
import { constantTimeEqual } from './crypto.ts';
import type { RemediationReport } from '../agent/loop.ts';

export const GITHUB_API = 'https://api.github.com';

/** Narrower than `typeof fetch` so tests can supply a plain function. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class GithubApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

/**
 * GitHub App authentication: a short-lived RS256 JWT proves the app identity,
 * then the app exchanges it for a repository-scoped installation token.
 */
export function createAppJwt(appId: string, privateKey: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  return `${header}.${payload}.${signer.sign(privateKey).toString('base64url')}`;
}

/** Constant-time verification of `X-Hub-Signature-256` over the raw body. */
export function verifyWebhookSignature(secret: string, rawBody: Buffer, header: string | undefined): boolean {
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return constantTimeEqual(expected, header);
}

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', 'read:user user:email');
  return url.toString();
}

export function installUrl(appSlug: string, state: string): string {
  return `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new?state=${encodeURIComponent(state)}`;
}

async function requestJson(
  url: string,
  init: RequestInit,
  fetchImpl: FetchLike,
): Promise<unknown> {
  const response = await fetchImpl(url, init);
  const text = await response.text();
  if (!response.ok) {
    const detail = text.replace(/\s+/g, ' ').slice(0, 300);
    throw new GithubApiError(response.status, `${init.method ?? 'GET'} ${redact(url)} -> ${response.status} ${detail}`);
  }
  if (text.trim().length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new GithubApiError(response.status, `non-JSON response from ${redact(url)}`);
  }
}

function redact(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

function headers(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'driftlock',
    ...extra,
  };
}

export interface OAuthTokenResult {
  accessToken: string;
  scope: string;
}

export async function exchangeOAuthCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  fetchImpl?: FetchLike;
}): Promise<OAuthTokenResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code: input.code,
    redirect_uri: input.redirectUri,
  });
  const raw = await requestJson('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'driftlock' },
    body,
  }, fetchImpl);
  if (!isRecord(raw)) throw new GithubApiError(502, 'oauth token response was not an object');
  if (typeof raw.error === 'string') throw new GithubApiError(401, `github oauth: ${raw.error}`);
  if (typeof raw.access_token !== 'string') throw new GithubApiError(502, 'oauth token missing in response');
  return { accessToken: raw.access_token, scope: typeof raw.scope === 'string' ? raw.scope : '' };
}

export interface GithubProfile {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
}

export async function fetchProfile(token: string, fetchImpl: FetchLike = fetch, apiBase = GITHUB_API): Promise<GithubProfile> {
  const raw = await requestJson(`${apiBase}/user`, { headers: headers(token) }, fetchImpl);
  if (!isRecord(raw) || typeof raw.id !== 'number' || typeof raw.login !== 'string') {
    throw new GithubApiError(502, 'unexpected GitHub user payload');
  }
  return {
    id: raw.id,
    login: raw.login,
    name: typeof raw.name === 'string' ? raw.name : null,
    email: typeof raw.email === 'string' ? raw.email : null,
    avatarUrl: typeof raw.avatar_url === 'string' ? raw.avatar_url : null,
  };
}

export interface GithubInstallation {
  id: number;
  accountLogin: string;
  accountType: string;
}

export async function fetchUserInstallations(token: string, fetchImpl: FetchLike = fetch, apiBase = GITHUB_API): Promise<GithubInstallation[]> {
  const raw = await requestJson(`${apiBase}/user/installations`, { headers: headers(token) }, fetchImpl);
  if (!isRecord(raw) || !Array.isArray(raw.installations)) return [];
  const out: GithubInstallation[] = [];
  for (const item of raw.installations) {
    if (!isRecord(item) || typeof item.id !== 'number' || !isRecord(item.account)) continue;
    const login = item.account.login;
    if (typeof login !== 'string') continue;
    out.push({
      id: item.id,
      accountLogin: login,
      accountType: typeof item.account.type === 'string' ? item.account.type : 'User',
    });
  }
  return out;
}

export interface GithubRepoSummary {
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
}

export async function fetchInstallationRepos(
  token: string,
  installationId: number,
  fetchImpl: FetchLike = fetch,
  apiBase = GITHUB_API,
): Promise<GithubRepoSummary[]> {
  const raw = await requestJson(
    `${apiBase}/user/installations/${installationId}/repositories?per_page=100`,
    { headers: headers(token) },
    fetchImpl,
  );
  if (!isRecord(raw) || !Array.isArray(raw.repositories)) return [];
  const out: GithubRepoSummary[] = [];
  for (const item of raw.repositories) {
    if (!isRecord(item) || typeof item.name !== 'string' || typeof item.full_name !== 'string') continue;
    if (!isRecord(item.owner) || typeof item.owner.login !== 'string') continue;
    out.push({
      name: item.name,
      fullName: item.full_name,
      owner: item.owner.login,
      defaultBranch: typeof item.default_branch === 'string' ? item.default_branch : 'main',
      private: item.private === true,
    });
  }
  return out;
}

export async function mintInstallationToken(input: {
  appId: string;
  privateKey: string;
  installationId: number;
  fetchImpl?: FetchLike;
  apiBase?: string;
}): Promise<{ token: string; expiresAt: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const apiBase = input.apiBase ?? GITHUB_API;
  const jwt = createAppJwt(input.appId, input.privateKey);
  const raw = await requestJson(`${apiBase}/app/installations/${input.installationId}/access_tokens`, {
    method: 'POST',
    headers: headers(jwt),
  }, fetchImpl);
  if (!isRecord(raw) || typeof raw.token !== 'string') {
    throw new GithubApiError(502, 'unexpected installation token payload');
  }
  return { token: raw.token, expiresAt: typeof raw.expires_at === 'string' ? raw.expires_at : '' };
}

export interface RepoRef {
  defaultBranch: string;
  headSha: string;
  treeSha: string;
}

export async function fetchRepoRef(
  token: string,
  owner: string,
  repo: string,
  fetchImpl: FetchLike = fetch,
  apiBase = GITHUB_API,
  branch?: string,
): Promise<RepoRef> {
  const repoRaw = await requestJson(`${apiBase}/repos/${owner}/${repo}`, { headers: headers(token) }, fetchImpl);
  if (!isRecord(repoRaw) || typeof repoRaw.default_branch !== 'string') {
    throw new GithubApiError(502, 'unexpected repository payload');
  }
  // Commit onto the branch the user connected, not blindly the default branch.
  const base = branch ?? repoRaw.default_branch;
  const refRaw = await requestJson(
    `${apiBase}/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(base)}`,
    { headers: headers(token) },
    fetchImpl,
  );
  if (!isRecord(refRaw) || !isRecord(refRaw.object) || typeof refRaw.object.sha !== 'string') {
    throw new GithubApiError(502, 'unexpected ref payload');
  }
  const commitRaw = await requestJson(
    `${apiBase}/repos/${owner}/${repo}/git/commits/${refRaw.object.sha}`,
    { headers: headers(token) },
    fetchImpl,
  );
  if (!isRecord(commitRaw) || !isRecord(commitRaw.tree) || typeof commitRaw.tree.sha !== 'string') {
    throw new GithubApiError(502, 'unexpected commit payload');
  }
  return {
    defaultBranch: repoRaw.default_branch,
    headSha: refRaw.object.sha,
    treeSha: commitRaw.tree.sha,
  };
}

export interface FileChange {
  path: string;
  content: string;
}

export async function openDraftPullRequest(input: {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
  branch: string;
  title: string;
  body: string;
  files: readonly FileChange[];
  fetchImpl?: FetchLike;
  apiBase?: string;
}): Promise<{ url: string; number: number }> {
  const ref = await fetchRepoRef(
    input.token,
    input.owner,
    input.repo,
    input.fetchImpl,
    input.apiBase,
    input.baseBranch,
  );
  const fetchImpl = input.fetchImpl ?? fetch;
  const apiBase = input.apiBase ?? GITHUB_API;
  const root = `${apiBase}/repos/${input.owner}/${input.repo}`;
  const treeEntries: { path: string; mode: string; type: string; sha: string }[] = [];

  for (const file of input.files) {
    const blob = await requestJson(`${root}/git/blobs`, {
      method: 'POST',
      headers: headers(input.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
    }, fetchImpl);
    if (!isRecord(blob) || typeof blob.sha !== 'string') throw new GithubApiError(502, `blob creation failed for ${file.path}`);
    treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const tree = await requestJson(`${root}/git/trees`, {
    method: 'POST',
    headers: headers(input.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ base_tree: ref.treeSha, tree: treeEntries }),
  }, fetchImpl);
  if (!isRecord(tree) || typeof tree.sha !== 'string') throw new GithubApiError(502, 'tree creation failed');

  const commit = await requestJson(`${root}/git/commits`, {
    method: 'POST',
    headers: headers(input.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ message: input.title, tree: tree.sha, parents: [ref.headSha] }),
  }, fetchImpl);
  if (!isRecord(commit) || typeof commit.sha !== 'string') throw new GithubApiError(502, 'commit creation failed');

  await requestJson(`${root}/git/refs`, {
    method: 'POST',
    headers: headers(input.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ref: `refs/heads/${input.branch}`, sha: commit.sha }),
  }, fetchImpl);

  const pr = await requestJson(`${root}/pulls`, {
    method: 'POST',
    headers: headers(input.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      title: input.title,
      head: input.branch,
      base: input.baseBranch,
      body: input.body,
      draft: false,
    }),
  }, fetchImpl);
  if (!isRecord(pr) || typeof pr.html_url !== 'string' || typeof pr.number !== 'number') {
    throw new GithubApiError(502, 'pull request creation failed');
  }
  return { url: pr.html_url, number: pr.number };
}

export interface PullState {
  state: string;
  merged: boolean;
  url: string;
}

export async function fetchPullState(
  token: string,
  owner: string,
  repo: string,
  number: number,
  fetchImpl: FetchLike = fetch,
  apiBase = GITHUB_API,
): Promise<PullState> {
  const raw = await requestJson(`${apiBase}/repos/${owner}/${repo}/pulls/${number}`, { headers: headers(token) }, fetchImpl);
  if (!isRecord(raw) || typeof raw.state !== 'string' || typeof raw.html_url !== 'string') {
    throw new GithubApiError(502, 'unexpected pull request payload');
  }
  return { state: raw.merged === true ? 'merged' : raw.state, merged: raw.merged === true, url: raw.html_url };
}

export function branchFor(remediationId: string, provider: string): string {
  const providerSlug = provider.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'api';
  return `driftlock/${providerSlug}-${remediationId.replace(/[^a-z0-9]+/g, '').slice(-12)}`;
}

export interface PrContext {
  provider: string;
  endpoint: string;
  summary: string;
  repoName: string;
  drift?: { kind: string; category: string; path: string; before: string | null; after: string | null; detail: string }[];
  impacts?: string[];
}

/** The PR body mirrors the gates. It never claims more than the evidence proves. */
export function composePullRequestBody(report: RemediationReport, context: PrContext): { title: string; body: string } {
  const hasBreaking = (context.drift ?? []).some((d) => d.kind === 'breaking');
  const title = hasBreaking
    ? `fix: handle ${context.provider} API change (${context.endpoint})`
    : `chore: adopt ${context.provider} API update (${context.endpoint})`;
  const lines: string[] = [
    '## What changed upstream',
    '',
    `- Provider: **${context.provider}**`,
    `- Contract: \`${context.endpoint}\``,
    `- Detection: ${context.summary}`,
    '',
  ];
  const drift = context.drift ?? [];
  if (drift.length > 0) {
    lines.push('### Changes (before → after)', '');
    for (const d of drift.slice(0, 30)) {
      const before = d.before ?? '(none)';
      const after = d.after ?? '(none)';
      lines.push(`- **${d.kind}** [${d.category}] \`${d.path}\`: ${before} → ${after}${d.detail ? ` — ${d.detail}` : ''}`);
    }
    if (drift.length > 30) lines.push(`- …and ${drift.length - 30} more`);
    lines.push('');
  }
  lines.push('## How it affects you', '');
  const impacts = context.impacts ?? [];
  if (impacts.length > 0) {
    for (const impact of impacts.slice(0, 30)) lines.push(`- ${impact}`);
    if (impacts.length > 30) lines.push(`- …and ${impacts.length - 30} more`);
  } else {
    lines.push('- Impacted code locations were not attached to this PR context (see changed files and report).');
  }
  lines.push('', hasBreaking ? '## What this patch does' : '## What this patch does (adoption)', '');
  const changed = report.changedFiles.filter((file) => !file.startsWith('.driftlock/'));
  if (changed.length > 0) {
    lines.push(`- Updates ${changed.length} file(s) to match the changed contract and keep behavior verified.`);
    for (const file of changed) lines.push(`- Changed: \`${file}\``);
  } else {
    lines.push('- No non-artifact file changes were recorded.');
  }
  if (report.integrity.addedTitles.length > 0) {
    lines.push(`- Adds/updates regression tests: ${report.integrity.addedTitles.map((t) => `\`${t}\``).join(', ')}`);
  }
  lines.push('', '## Verification (run by DriftLock, not the agent)', '');
  if (report.proof) {
    for (const gate of report.proof.gates) {
      lines.push(`- ${gate.passed ? 'PASS' : 'FAIL'} **${gate.name}**: ${gate.detail}`);
    }
  } else {
    lines.push('- Proof gates did not run.');
  }
  lines.push('');
  lines.push(`- Test integrity preserved: ${report.integrity.preserved ? 'yes' : 'no'}`);
  if (report.integrity.addedTitles.length > 0) {
    lines.push(`- Tests added: ${report.integrity.addedTitles.map((title) => `\`${title}\``).join(', ')}`);
  }
  lines.push('', '## Not verified', '');
  for (const item of report.unverified) lines.push(`- ${item}`);
  lines.push('', '## Review', '');
  lines.push('- Human review is required before merging. Do not auto-merge.');
  lines.push(`- Prepared by DriftLock for \`${context.repoName}\`. DriftLock never merges or deploys.`);
  return { title, body: `${lines.join('\n')}\n` };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
