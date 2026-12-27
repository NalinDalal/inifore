import type { RepoSourceRow } from '../db.ts';
import type { RepoSummary } from '../queries.ts';
import type { GithubInstallation, GithubRepoSummary } from '../github.ts';
import { badge, emptyState, escapeHtml, pageHeader, timeAgo } from './layout.ts';
import { providerChips } from './common.ts';

export interface ReposInput {
  repos: RepoSummary[];
  csrf: string;
  githubReady: boolean;
  githubMissing: string[];
  allowLocalRepos: boolean;
  installations: GithubInstallation[];
  githubRepos: GithubRepoSummary[] | null;
  githubError: string | null;
  signedInWithGithub: boolean;
}

export function renderRepos(input: ReposInput): string {
  const existing = new Set(input.repos.map((summary) => summary.repo.full_name));

  const repoRows = input.repos.length === 0
    ? null
    : `<section class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Repository</th><th>Source</th><th>Providers</th><th>Sources</th><th>Last sync</th><th class="right">Changes</th></tr></thead>
        <tbody>${input.repos.map((summary) => `<tr>
          <td><div class="primary"><a href="/repos/${escapeHtml(summary.repo.id)}">${escapeHtml(summary.repo.full_name)}</a></div><div class="secondary">${escapeHtml(summary.repo.default_branch ?? 'main')} · ${summary.repo.monitoring === 1 ? 'monitoring' : 'paused'}</div></td>
          <td>${summary.repo.source === 'github' ? badge('GitHub', 'neutral') : badge('local', 'info')}</td>
          <td>${providerChips(summary.providers)}</td>
          <td class="secondary">${summary.sources}</td>
          <td class="secondary nowrap">${escapeHtml(timeAgo(summary.repo.last_synced_at))}${summary.repo.last_sync_status === 'degraded' ? ` ${badge('degraded', 'warn')}` : ''}${summary.repo.last_sync_status === 'error' ? ` ${badge('error', 'danger')}` : ''}</td>
          <td class="right">${summary.breaking > 0 ? `<span class="danger-text strong">${summary.breaking} breaking</span>` : `${summary.changes} total`}</td>
        </tr>`).join('')}</tbody>
      </table></div></section>`;

  const githubPanel = !input.githubReady
    ? `<section class="panel">
        <div class="panel-head"><h2>GitHub</h2>${badge('not configured', 'warn')}</div>
        <div class="panel-body small">
          <p class="muted" style="margin-bottom:10px">This server has no GitHub App yet, so it cannot install, clone, or open pull requests. The App credentials are server environment variables; nothing here asks for a personal access token.</p>
          <p class="muted">Missing: <span class="mono">${input.githubMissing.map(escapeHtml).join(', ') || 'GITHUB_APP_*'}</span></p>
          <p style="margin-top:10px"><a href="/settings">Read the setup guide →</a></p>
        </div>
      </section>`
    : `<section class="panel">
        <div class="panel-head"><h2>GitHub</h2>${badge('App configured', 'ok')}</div>
        <div class="panel-body stack">
          ${input.installations.length === 0
            ? `<p class="small muted">The App is not installed on any account yet. Install it, choose repositories, and GitHub will return here.</p>
               <div><a class="btn btn-primary" href="/github/install">Install GitHub App</a></div>`
            : `<p class="small muted">Installed on ${input.installations.map((installation) => `<span class="mono">${escapeHtml(installation.accountLogin)}</span>`).join(', ')}.</p>
               <div><a class="btn" href="/github/install">Manage installation on GitHub</a></div>`}
          ${input.githubError ? `<p class="notice notice-danger small">${escapeHtml(input.githubError)}</p>` : ''}
          ${input.githubRepos === null
            ? (input.signedInWithGithub
              ? `<p class="small muted">Repository list unavailable. Reload to try again.</p>`
              : `<p class="small muted">Sign in with GitHub to list the repositories this installation can access.</p><div><a class="btn" href="/auth/github?next=/repos">Sign in with GitHub</a></div>`)
            : input.githubRepos.length === 0
              ? `<p class="small muted">No repositories are available to this installation. Add repositories in the GitHub App settings.</p>`
              : `<div><div class="section-head"><h3>Available repositories</h3><span class="tiny muted">${input.githubRepos.length}</span></div>
                  <div class="table-wrap"><table><thead><tr><th>Repository</th><th>Visibility</th><th class="right"></th></tr></thead><tbody>${input.githubRepos.map((repo) => {
                    const connected = existing.has(repo.fullName);
                    return `<tr>
                      <td><div class="primary">${escapeHtml(repo.fullName)}</div><div class="secondary">${escapeHtml(repo.defaultBranch)}</div></td>
                      <td>${repo.private ? badge('private', 'neutral') : badge('public', 'neutral')}</td>
                      <td class="right">${connected
                        ? '<span class="muted small">connected</span>'
                        : `<form method="post" action="/repos/github" class="inline" data-busy>${csrfInput(input.csrf)}<input type="hidden" name="owner" value="${escapeHtml(repo.owner)}"><input type="hidden" name="name" value="${escapeHtml(repo.name)}"><input type="hidden" name="defaultBranch" value="${escapeHtml(repo.defaultBranch)}"><button class="btn btn-sm" type="submit">Connect</button></form>`}</td>
                    </tr>`;
                  }).join('')}</tbody></table></div></div>`}
        </div>
      </section>`;

  const localPanel = input.allowLocalRepos
    ? `<section class="panel">
        <div class="panel-head"><h2>Local checkout</h2>${badge('development', 'warn')}</div>
        <div class="panel-body">
          <p class="small muted" style="margin-bottom:12px">Runs the full pipeline against a repository already on this machine. Pull request creation is disabled for local repositories. This option exists because it lets you validate detection and remediation without a GitHub App.</p>
          <form method="post" action="/repos/local">
            ${csrfInput(input.csrf)}
            <div class="form-row">
              <label for="local-path">Absolute path</label>
              <input id="local-path" type="text" name="path" placeholder="/Users/you/project" required autocomplete="off">
              <span class="hint">The path is stored on the server and must be readable by the DriftLock process.</span>
            </div>
            <div class="form-row">
              <label for="local-name">Display name <span class="hint">(optional)</span></label>
              <input id="local-name" type="text" name="name" placeholder="my-service" autocomplete="off">
            </div>
            <button class="btn btn-primary" type="submit">Connect local repository</button>
          </form>
        </div>
      </section>`
    : '';

  return `${pageHeader({
    title: 'Repositories',
    subtitle: 'DriftLock watches the providers your code calls and matches their changes against real call sites. Evidence stays per repository.',
  })}
  ${repoRows ?? emptyState('No repositories connected', 'Connect a GitHub repository (or a local checkout in development) to start a baseline.')}
  <div class="grid-2" style="margin-top:20px;align-items:start">
    ${githubPanel}
    ${localPanel || `<section class="panel"><div class="panel-head"><h2>Local checkout</h2></div><div class="panel-body small muted">Disabled on this server. Set <span class="mono">DRIFTLOCK_ALLOW_LOCAL_REPOS=1</span> to connect a path for local evaluation.</div></section>`}
  </div>`;
}

export interface EndpointSearchResult {
  provider: string | null;
  target: string | null;
  pattern: string;
  file: string;
  line: number;
  snippet: string;
  detail: string;
}

export interface EndpointSearch {
  q: string;
  total: number;
  results: EndpointSearchResult[];
}

export interface RepoDetailInput {
  repo: RepoSummary;
  sources: RepoSourceRow[];
  changes: string;
  csrf: string;
  activeSyncJobId: string | null;
  agentConfigured: boolean;
  githubReady: boolean;
  discovery?: Record<string, unknown> | null;
  endpointSearch?: EndpointSearch;
}

export function renderRepoDetail(input: RepoDetailInput): string {
  const sourceRows = input.sources.length === 0
    ? '<p class="small muted">No provider sources configured yet. Run a sync to auto-detect providers from the code, or add a source manually.</p>'
    : `<div class="table-wrap"><table>
        <thead><tr><th>Provider</th><th>Kind</th><th>Label</th><th>URL</th><th>Origin</th><th class="right"></th></tr></thead>
        <tbody>${input.sources.map((source) => `<tr>
          <td class="primary">${escapeHtml(source.provider)}</td>
          <td>${badge(source.kind, 'neutral')}</td>
          <td class="secondary">${escapeHtml(source.label)}</td>
          <td><span class="mono tiny snippet">${escapeHtml(source.url)}</span></td>
          <td class="secondary small">${escapeHtml(source.origin)}</td>
          <td class="right"><form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/sources/${escapeHtml(source.id)}/remove" class="inline" data-confirm="Remove this source? Its stored evidence is kept.">${csrfInput(input.csrf)}<button class="btn btn-sm btn-ghost" type="submit">Remove</button></form></td>
        </tr>`).join('')}</tbody>
      </table></div>`;

  return `${pageHeader({
    title: input.repo.repo.full_name,
    breadcrumb: `<a href="/repos">Repositories</a><span>/</span>${escapeHtml(input.repo.repo.full_name)}`,
    subtitle: `${input.repo.repo.source === 'github' ? 'GitHub repository' : 'Local checkout'} · baseline stored ${escapeHtml(timeAgo(input.repo.repo.last_synced_at))}${input.repo.repo.last_sync_status ? ` · last sync ${escapeHtml(input.repo.repo.last_sync_status)}` : ''}`,
    actions: `<form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/sync" class="inline" data-busy>${csrfInput(input.csrf)}<button class="btn btn-primary" type="submit" ${input.activeSyncJobId ? 'disabled' : ''}>${input.activeSyncJobId ? 'Sync running' : 'Sync now'}</button></form>`,
  })}
  ${input.activeSyncJobId ? `<div class="job" data-job="${escapeHtml(input.activeSyncJobId)}" data-job-reload="1"><div class="job-row"><span class="job-label">Repository sync</span><span class="job-status" data-job-message>queued</span></div><div class="progress"><span class="progress-bar" data-job-bar style="width:0%"></span></div><div class="job-meta" data-job-progress>0%</div></div>` : ''}
  ${input.repo.repo.last_sync_error ? `<p class="notice notice-warn small">Last sync reported: ${escapeHtml(input.repo.repo.last_sync_error)}</p>` : ''}
  <div class="callout-grid section">
    <div class="callout"><div class="callout-label">Providers</div><div class="callout-value">${providerChips(input.repo.providers)}</div></div>
    <div class="callout"><div class="callout-label">Detected changes</div><div class="callout-value">${input.repo.changes} <span class="muted small">(${input.repo.breaking} breaking)</span></div></div>
    <div class="callout"><div class="callout-label">Monitoring</div><div class="callout-value">${input.repo.repo.monitoring === 1 ? '<span class="ok-text strong">Active</span>' : '<span class="warn-text strong">Paused</span>'}</div></div>
  </div>
  <div class="detail-grid">
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Provider sources</h2><span class="tiny muted">Baseline is per source</span></div>
        ${sourceRows}
        <div class="panel-foot">
          <form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/sources" class="form-grid" style="width:100%">
            ${csrfInput(input.csrf)}
            <div class="form-row" style="margin:0"><label for="src-url">Add a source URL</label><input id="src-url" type="url" name="url" placeholder="https://example.com/openapi.json" required></div>
            <div class="form-row" style="margin:0"><label for="src-provider">Provider</label><input id="src-provider" type="text" name="provider" placeholder="Stripe" required></div>
            <div class="form-row" style="margin:0"><label for="src-kind">Kind</label><select id="src-kind" name="kind"><option value="spec">OpenAPI / spec</option><option value="changelog">Changelog</option><option value="docs">Docs</option><option value="release">Releases</option></select></div>
            <div class="form-row" style="margin:0"><label for="src-label">Label</label><input id="src-label" type="text" name="label" placeholder="openapi"></div>
            <div><button class="btn" type="submit">Add source</button></div>
          </form>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Endpoints</h2><span class="tiny muted">Search scanned API usage</span></div>
        <div class="panel-body">
          <form method="get" action="/repos/${escapeHtml(input.repo.repo.id)}" class="form-grid" style="width:100%;align-items:end">
            <div class="form-row" style="margin:0;flex:1">
              <label for="endpoint-q">Search endpoints</label>
              <input id="endpoint-q" type="text" name="q" value="${escapeHtml(input.endpointSearch?.q ?? '')}" placeholder="provider, URL, route, file..." autocomplete="off">
              <span class="hint">Matches target, provider, file, pattern, and snippet from the repo inventory.</span>
            </div>
            <div><button class="btn" type="submit">Search</button>${input.endpointSearch ? ` <a class="btn btn-ghost" href="/repos/${escapeHtml(input.repo.repo.id)}">Clear</a>` : ''}</div>
          </form>
        </div>
        ${renderEndpointSearch(input.endpointSearch, input.repo.repo.id)}
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Recent changes</h2><a class="small" href="/changes?filter=all">All changes</a></div>
        ${input.changes}
      </section>
    </div>
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Repository</h2></div>
        <div class="panel-body"><dl class="kv">
          <dt>Full name</dt><dd class="mono small">${escapeHtml(input.repo.repo.full_name)}</dd>
          <dt>Connection</dt><dd>${input.repo.repo.source === 'github' ? 'GitHub App installation' : 'Local checkout'}</dd>
          <dt>Default branch</dt><dd class="mono small">${escapeHtml(input.repo.repo.default_branch ?? 'main')}</dd>
          <dt>Workspace</dt><dd class="mono tiny">${escapeHtml(input.repo.repo.workspace)}</dd>
          <dt>Connected</dt><dd>${escapeHtml(timeAgo(input.repo.repo.created_at))}</dd>
          <dt>Last sync</dt><dd>${escapeHtml(timeAgo(input.repo.repo.last_synced_at))}</dd>
        </dl></div>
        <div class="panel-foot">
          <form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/monitoring" class="inline">${csrfInput(input.csrf)}<input type="hidden" name="monitoring" value="${input.repo.repo.monitoring === 1 ? '0' : '1'}"><button class="btn btn-sm" type="submit">${input.repo.repo.monitoring === 1 ? 'Pause monitoring' : 'Resume monitoring'}</button></form>
          <form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/remove" class="inline" data-confirm="Disconnect this repository? Stored evidence and change history are removed from the dashboard.">${csrfInput(input.csrf)}<button class="btn btn-sm btn-danger" type="submit">Disconnect</button></form>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Pipeline readiness</h2></div>
        <div class="panel-body small" style="display:grid;gap:8px">
          <div class="actions-row">${input.agentConfigured ? badge('agent configured', 'ok') : badge('agent missing', 'warn')}<span class="muted">investigation + remediation</span></div>
          <div class="actions-row">${input.githubReady ? badge('GitHub ready', 'ok') : badge('GitHub missing', 'warn')}<span class="muted">pull requests</span></div>
          <p class="muted" style="margin-top:4px">Detection and proof need no agent. Only investigation classification and fix generation do.</p>
        </div>
      </section>
      ${renderDiscovery(input)}
      ${renderRepoConfig(input)}
    </div>
  </div>`;
}

function renderEndpointSearch(search: EndpointSearch | undefined, repoId: string): string {
  if (!search) {
    return `<div class="panel-foot small muted">Enter a query to find scanned endpoints (target/URL, provider, file, pattern).</div>`;
  }
  if (search.results.length === 0) {
    return `<div class="panel-foot small muted">No endpoints matched <span class="mono">${escapeHtml(search.q)}</span>. Try a provider name, URL fragment, or file path.</div>`;
  }
  const rows = search.results.map((r) => {
    const target = r.target ?? '(unknown target)';
    const provider = r.provider ?? 'unresolved';
    return `<tr>
      <td><div class="primary mono small">${escapeHtml(target)}</div><div class="secondary tiny">${escapeHtml(r.detail)}</div></td>
      <td>${escapeHtml(provider)}</td>
      <td>${badge(r.pattern, 'neutral')}</td>
      <td class="mono tiny">${escapeHtml(r.file)}:${r.line}</td>
    </tr>`;
  }).join('');
  const cap = search.total > search.results.length ? `<div class="panel-foot small muted">Showing ${search.results.length} of ${search.total} matches. Refine the query to narrow results.</div>` : '';
  return `<div class="table-wrap"><table>
    <thead><tr><th>Endpoint / target</th><th>Provider</th><th>Pattern</th><th>Location</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>${cap}`;
}

function csrfInput(csrf: string): string {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

function asArray(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function asObj(v: unknown): Record<string, unknown> | null { return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null; }

function renderDiscovery(input: RepoDetailInput): string {
  const d = input.discovery;
  if (!d) return `<section class="panel"><div class="panel-head"><h2>Discovery</h2></div><div class="panel-body small muted">No discovery result yet. Run a sync to detect providers, SDKs, API versions, and contract sources.</div></section>`;
  const providers = asArray(d.providers).map(asObj).filter(Boolean) as Record<string, unknown>[];
  const sdks = asArray(d.sdks).map(asObj).filter(Boolean) as Record<string, unknown>[];
  const versions = asArray(d.apiVersions).map(asObj).filter(Boolean) as Record<string, unknown>[];
  const selected = asArray(d.selected).map(asObj).filter(Boolean) as Record<string, unknown>[];
  const unresolved = asArray(d.unresolved).map(asObj).filter(Boolean) as Record<string, unknown>[];
  const warnings = asArray(d.warnings).filter((x): x is string => typeof x === 'string');
  return `<section class="panel">
    <div class="panel-head"><h2>Discovery</h2><span class="tiny muted">Evidence-based, persisted</span></div>
    <div class="panel-body small" style="display:grid;gap:10px">
      <div><div class="strong">Detected providers</div>${providers.length === 0 ? '<div class="muted">None detected.</div>' : `<ul class="small">${providers.map((p)=>`<li>${escapeHtml(String(p.name))} ${badge(String(p.confidence ?? 'low'), p.confidence==='high'?'ok':p.confidence==='medium'?'warn':'neutral')}</li>`).join('')}</ul>`}</div>
      <div><div class="strong">SDKs</div>${sdks.length === 0 ? '<div class="muted">None detected.</div>' : `<ul class="small">${sdks.map((s)=>`<li class="mono">${escapeHtml(String(s.provider))}: ${escapeHtml(String(s.packageName))}@${escapeHtml(String(s.version ?? 'unknown'))} <span class="muted">(${escapeHtml(String(s.manifest))})</span></li>`).join('')}</ul>`}</div>
      <div><div class="strong">API version inference</div>${versions.length === 0 ? '<div class="muted">No explicit API version found in code/config.</div>' : `<ul class="small">${versions.map((v)=>`<li>${escapeHtml(String(v.provider))}: <span class="mono">${escapeHtml(String(v.version ?? 'unresolved'))}</span> ${badge(String(v.confidence ?? 'low'), v.confidence==='high'?'ok':'warn')} <span class="muted">${escapeHtml(String(v.source))}</span></li>`).join('')}</ul>`}</div>
      <div><div class="strong">Selected contract sources</div>${selected.length === 0 ? '<div class="muted">No contract selected. Add .driftlockrc.json or a source.</div>' : `<ul class="small">${selected.map((c)=>`<li><span class="mono">${escapeHtml(String(c.provider))}</span> ${badge(String(c.resolution ?? 'unknown'), c.resolution==='pinned'||c.resolution==='exact'?'ok':c.resolution==='floating'?'warn':'danger')} <span class="mono tiny">${escapeHtml(String(c.url))}</span><div class="muted tiny">${escapeHtml(String(c.reason ?? ''))}</div></li>`).join('')}</ul>`}</div>
      ${unresolved.length > 0 ? `<div><div class="strong">Unresolved / ambiguous</div><ul class="small">${unresolved.map((u)=>`<li><span class="mono">${escapeHtml(String(u.provider))}</span>: ${escapeHtml(String(u.reason ?? ''))}</li>`).join('')}</ul></div>` : ''}
      ${warnings.length > 0 ? `<p class="notice notice-warn small">${warnings.map(escapeHtml).join('<br>')}</p>` : ''}
    </div>
  </section>`;
}

function renderRepoConfig(input: RepoDetailInput): string {
  const r = input.repo.repo;
  return `<section class="panel">
    <div class="panel-head"><h2>Repository settings</h2><span class="tiny muted">Per-repo; isolated</span></div>
    <div class="panel-body">
      <form method="post" action="/repos/${escapeHtml(input.repo.repo.id)}/settings" class="stack">
        ${csrfInput(input.csrf)}
        <div class="form-row"><label for="test-cmd">Test command</label><input id="test-cmd" name="test_cmd" type="text" value="${escapeHtml(String(r.test_cmd ?? ''))}" placeholder="npm test"><span class="hint">Runs in the repository workspace for preflight and proof.</span></div>
        <div class="form-row"><label for="agent-cmd">Agent command</label><input id="agent-cmd" name="agent_cmd" type="text" value="${escapeHtml(String(r.agent_cmd ?? ''))}" placeholder="opencode run -m ..."><span class="hint">Overrides DRIFTLOCK_AGENT_CMD for this repo only.</span></div>
        <div class="form-row"><label for="agent-provider">Agent provider (label)</label><input id="agent-provider" name="agent_provider" type="text" value="${escapeHtml(String(r.agent_provider ?? ''))}" placeholder="opencode"></div>
        <div class="form-row"><label for="agent-model">Agent model (label)</label><input id="agent-model" name="agent_model" type="text" value="${escapeHtml(String(r.agent_model ?? ''))}" placeholder="google/gemini-3.5-flash-lite"></div>
        <div class="form-row"><label for="agent-timeout">Agent/test timeout (ms)</label><input id="agent-timeout" name="agent_timeout_ms" type="number" min="1000" value="${escapeHtml(String(r.agent_timeout_ms ?? ''))}" placeholder="600000"></div>
        <div class="form-row"><label for="max-rounds">Max agent rounds</label><input id="max-rounds" name="max_rounds" type="number" min="1" max="10" value="${escapeHtml(String(r.max_rounds ?? ''))}" placeholder="2"></div>
        <div class="form-row"><label for="provider-override">Provider/contract override (URL or empty)</label><input id="provider-override" name="provider_override" type="text" value="${escapeHtml(String(r.provider_override ?? ''))}" placeholder="https://.../openapi.json"><span class="hint">Advanced override. Prefer .driftlockrc.json or auto-discovery.</span></div>
        <div><button class="btn" type="submit">Save settings</button></div>
      </form>
    </div>
  </section>`;
}
