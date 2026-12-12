import type { JobRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { badge, escapeHtml, pageHeader, timeAgo } from './layout.ts';
import { jobStatus, jobTypeLabel } from './common.ts';

export interface SettingsInput {
  config: WebConfig;
  githubReady: boolean;
  githubMissing: string[];
  userAgentCmd: string | null;
  effectiveAgentCmd: string | null;
  canEditAgent: boolean;
  csrf: string;
  jobs: JobRow[];
  dataDirWritable: boolean;
}

export function renderSettings(input: SettingsInput): string {
  const { config } = input;
  const status = (ok: boolean, okLabel: string, missingLabel: string): string => ok ? badge(okLabel, 'ok') : badge(missingLabel, 'warn');

  const jobs = input.jobs.length === 0
    ? '<p class="small muted">No jobs have run on this server yet.</p>'
    : `<div class="table-wrap"><table><thead><tr><th>Job</th><th>Status</th><th>Attempt</th><th>Message</th><th class="right">Created</th></tr></thead><tbody>${input.jobs.map((job) => {
      const state = jobStatus(job);
      return `<tr><td>${escapeHtml(jobTypeLabel(job.type))}<div class="secondary mono tiny">${escapeHtml(job.id)}</div></td><td>${badge(state.label, state.tone)}</td><td class="secondary">${job.attempt}/${job.max_attempts}</td><td class="secondary small">${escapeHtml(job.error ?? job.message)}</td><td class="right secondary nowrap">${escapeHtml(timeAgo(job.created_at))}</td></tr>`;
    }).join('')}</tbody></table></div>`;

  return `${pageHeader({
    title: 'Settings',
    subtitle: 'Server configuration is read from the environment. Secrets are never rendered or sent to the browser.',
  })}
  <div class="detail-grid">
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Agent</h2>${status(input.effectiveAgentCmd !== null, 'configured', 'not configured')}</div>
        <div class="panel-body stack">
          <p class="small muted">DriftLock never calls an LLM. Investigation and remediation run an external command you control. Use a command that can read a prompt argument and write a decision file, such as <span class="mono">opencode run</span> or <span class="mono">claude -p</span>.</p>
          <dl class="kv">
            <dt>Environment</dt><dd class="mono small">${escapeHtml(config.agentCmd ?? 'DRIFTLOCK_AGENT_CMD is not set')}</dd>
            <dt>Your override</dt><dd class="mono small">${escapeHtml(input.userAgentCmd ?? 'none')}</dd>
            <dt>Effective</dt><dd class="mono small">${escapeHtml(input.effectiveAgentCmd ?? 'none')}</dd>
            <dt>Timeout</dt><dd>${Math.round(config.agentTimeoutMs / 1000)}s per agent run</dd>
          </dl>
          ${input.canEditAgent
            ? `<form method="post" action="/settings/agent">
                <input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">
                <div class="form-row"><label for="agent-cmd">Local operator override <span class="hint">(development only)</span></label><input id="agent-cmd" type="text" name="agentCmd" value="${escapeHtml(input.userAgentCmd ?? '')}" placeholder="opencode run" autocomplete="off"><span class="hint">Stored for your account on this server. Leave empty to use the environment value. This executes a shell command, so it is only offered when local auth is enabled.</span></div>
                <button class="btn" type="submit">Save agent command</button>
              </form>`
            : `<p class="notice small">Per-account agent overrides are disabled because local auth is off. Set <span class="mono">DRIFTLOCK_AGENT_CMD</span> in the server environment.</p>`}
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>GitHub App</h2>${status(input.githubReady, 'configured', 'incomplete')}</div>
        <div class="panel-body stack">
          <p class="small muted">The app uses installation tokens minted per repository. It needs read access to code plus read/write on contents and pull requests — never admin, actions, or merge rights.</p>
          <dl class="kv">
            <dt>App ID</dt><dd>${status(Boolean(config.github.appId), 'set', 'missing')}</dd>
            <dt>App slug</dt><dd>${status(Boolean(config.github.appSlug), 'set', 'missing')}</dd>
            <dt>Private key</dt><dd>${status(Boolean(config.github.privateKey), 'set', 'missing')}</dd>
            <dt>OAuth client</dt><dd>${status(Boolean(config.github.clientId && config.github.clientSecret), 'set', 'missing')}</dd>
            <dt>Webhook secret</dt><dd>${status(Boolean(config.github.webhookSecret), 'set', 'missing')}</dd>
          </dl>
          ${input.githubMissing.length > 0 ? `<p class="notice notice-warn small">Missing environment variables: <span class="mono">${input.githubMissing.map(escapeHtml).join(', ')}</span></p>` : ''}
          <details class="disclosure"><summary>Setup checklist</summary><div class="disclosure-body small muted" style="display:grid;gap:8px">
            <div>1. Create a GitHub App. Callback URL: <span class="mono">${escapeHtml(`${config.publicUrl}/auth/github/callback`)}</span>. Setup URL: <span class="mono">${escapeHtml(`${config.publicUrl}/github/install/callback`)}</span>. Webhook URL: <span class="mono">${escapeHtml(`${config.publicUrl}/webhooks/github`)}</span>.</div>
            <div>2. Repository permissions: Contents <span class="strong">read and write</span> (branch + commit), Pull requests <span class="strong">read and write</span>, Metadata <span class="strong">read</span>. No merge or workflow permission.</div>
            <div>3. Subscribe to <span class="mono">installation</span>, <span class="mono">installation_repositories</span>, <span class="mono">push</span>, and <span class="mono">pull_request</span> events.</div>
            <div>4. Put <span class="mono">GITHUB_APP_ID</span>, <span class="mono">GITHUB_APP_SLUG</span>, <span class="mono">GITHUB_APP_PRIVATE_KEY</span>, <span class="mono">GITHUB_CLIENT_ID</span>, <span class="mono">GITHUB_CLIENT_SECRET</span>, <span class="mono">GITHUB_WEBHOOK_SECRET</span> in the server environment and restart.</div>
            <div>5. The App is installed per account from <a href="/repos">Repositories</a>.</div>
          </div></details>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Recent jobs</h2><span class="tiny muted">Durable across refresh and restart</span></div>
        <div class="panel-body flush">${jobs}</div>
      </section>
    </div>
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Server</h2></div>
        <div class="panel-body"><dl class="kv">
          <dt>Mode</dt><dd>${config.production ? badge('production', 'ok') : badge('development', 'warn')}</dd>
          <dt>Public URL</dt><dd class="mono small">${escapeHtml(config.publicUrl)}</dd>
          <dt>Listening</dt><dd class="mono small">${escapeHtml(config.host)}:${config.port}</dd>
          <dt>Data directory</dt><dd class="mono tiny">${escapeHtml(config.dataDir)} ${input.dataDirWritable ? badge('writable', 'ok') : badge('not writable', 'danger')}</dd>
          <dt>Local auth</dt><dd>${config.allowLocalAuth ? badge('enabled', 'warn') : badge('disabled', 'ok')}</dd>
          <dt>Local repos</dt><dd>${config.allowLocalRepos ? badge('enabled', 'warn') : badge('disabled', 'ok')}</dd>
          <dt>Job timeout</dt><dd>${Math.round(config.jobTimeoutMs / 60000)} minutes</dd>
          <dt>Test command</dt><dd class="mono small">${escapeHtml(config.testCmd)}</dd>
        </dl></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Security posture</h2></div>
        <div class="panel-body small muted" style="display:grid;gap:8px">
          <div>OAuth tokens are encrypted at rest with AES-256-GCM.</div>
          <div>Sessions are stored as SHA-256 hashes; cookies are HttpOnly and SameSite=Lax.</div>
          <div>Every mutating form carries a session-bound CSRF token and cross-origin POSTs are rejected.</div>
          <div>Webhook deliveries are verified with HMAC-SHA256 over the raw body.</div>
          <div>All rendered values are escaped; CSP forbids inline script.</div>
          <div>DriftLock never merges, deploys, or force-pushes.</div>
        </div>
      </section>
      ${config.allowLocalAuth ? `<section class="panel"><div class="panel-head"><h2>Development login</h2>${badge('local only', 'warn')}</div><div class="panel-body small muted">Local auth is on. Anyone who can reach this port can sign in as the local operator. Turn it off before exposing the server.</div></section>` : ''}
    </div>
  </div>`;
}
