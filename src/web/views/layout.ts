export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTime(iso: string | null): string {
  if (!iso) return 'never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getUTCMonth()];
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${month} ${date.getUTCDate()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return iso;
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info';

export function badge(text: string, tone: Tone = 'neutral'): string {
  return `<span class="chip chip-${tone}">${escapeHtml(text)}</span>`;
}

export function severityBadge(severity: string): string {
  if (severity === 'breaking') return badge('breaking', 'danger');
  if (severity === 'warning') return badge('warning', 'warn');
  return badge('info', 'neutral');
}

export function classificationBadge(classification: string | null): string {
  if (classification === 'affected') return badge('affected', 'danger');
  if (classification === 'potentially_affected') return badge('needs review', 'warn');
  if (classification === 'not_affected') return badge('not affected', 'ok');
  return badge('not investigated', 'neutral');
}

export function investigationStatusBadge(status: string): string {
  if (status === 'succeeded') return badge('investigated', 'ok');
  if (status === 'running') return badge('investigating', 'info');
  if (status === 'queued') return badge('queued', 'neutral');
  if (status === 'needs_review') return badge('needs review', 'warn');
  return badge('failed', 'danger');
}

export function remediationStatusBadge(status: string): string {
  if (status === 'proven') return badge('proven', 'ok');
  if (status === 'not_proven') return badge('not proven', 'warn');
  if (status === 'running') return badge('running', 'info');
  if (status === 'verifying') return badge('verifying', 'info');
  if (status === 'queued') return badge('queued', 'neutral');
  return badge('failed', 'danger');
}

export function codeBlock(text: string, language = ''): string {
  return `<pre class="code${language ? ` code-${escapeHtml(language)}` : ''}"><code>${escapeHtml(text)}</code></pre>`;
}

export function emptyState(title: string, body: string, action = ''): string {
  return `<div class="empty"><div class="empty-title">${escapeHtml(title)}</div><div class="empty-body">${body}</div>${action}</div>`;
}

export function pageHeader(input: {
  title: string;
  subtitle?: string;
  actions?: string;
  breadcrumb?: string;
}): string {
  return `<header class="page-head">
    ${input.breadcrumb ? `<div class="breadcrumb">${input.breadcrumb}</div>` : ''}
    <div class="page-head-row">
      <div>
        <h1>${escapeHtml(input.title)}</h1>
        ${input.subtitle ? `<p class="subtitle">${input.subtitle}</p>` : ''}
      </div>
      ${input.actions ? `<div class="page-actions">${input.actions}</div>` : ''}
    </div>
  </header>`;
}

export function stat(label: string, value: number | string, href?: string): string {
  const body = `<div class="stat-value">${escapeHtml(String(value))}</div><div class="stat-label">${escapeHtml(label)}</div>`;
  return href ? `<a class="stat" href="${escapeHtml(href)}">${body}</a>` : `<div class="stat">${body}</div>`;
}

export function csrfField(csrf: string): string {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

export interface LayoutInput {
  title: string;
  active: 'dashboard' | 'changes' | 'repos' | 'prs' | 'settings' | 'none';
  user: { login: string; avatar_url: string | null } | null;
  csrf: string | null;
  content: string;
  githubReady: boolean;
  localMode: boolean;
  flash?: string | null;
  flashTone?: 'ok' | 'danger' | 'warn';
}

const NAV: { key: LayoutInput['active']; href: string; label: string }[] = [
  { key: 'dashboard', href: '/', label: 'Overview' },
  { key: 'changes', href: '/changes', label: 'API changes' },
  { key: 'repos', href: '/repos', label: 'Repositories' },
  { key: 'prs', href: '/prs', label: 'Pull requests' },
  { key: 'settings', href: '/settings', label: 'Settings' },
];

function navIcon(key: string): string {
  const common = 'class="nav-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  if (key === 'dashboard') return `<svg ${common}><rect x="2" y="2" width="5" height="5"/><rect x="9" y="2" width="5" height="5"/><rect x="2" y="9" width="5" height="5"/><rect x="9" y="9" width="5" height="5"/></svg>`;
  if (key === 'changes') return `<svg ${common}><path d="M2 8h3l2-5 2 10 2-5h3"/></svg>`;
  if (key === 'repos') return `<svg ${common}><path d="M3 2.5h7a2 2 0 0 1 2 2V14H5a2 2 0 0 1-2-2V2.5z"/><path d="M5 11h7"/></svg>`;
  if (key === 'prs') return `<svg ${common}><circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6"/><path d="M12 11V7a2 2 0 0 0-2-2H8"/><path d="M9.5 3.5 8 5l1.5 1.5"/></svg>`;
  return `<svg ${common}><circle cx="8" cy="8" r="2.5"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"/></svg>`;
}

export function renderLayout(input: LayoutInput): string {
  const nav = NAV.map((item) => `<a class="nav-item${input.active === item.key ? ' is-active' : ''}" href="${item.href}"${input.active === item.key ? ' aria-current="page"' : ''}>${navIcon(item.key)}<span>${item.label}</span></a>`).join('');
  const user = input.user
    ? `<div class="rail-user">
        ${input.user.avatar_url
          ? `<img class="avatar" src="${escapeHtml(input.user.avatar_url)}" alt="" width="24" height="24">`
          : `<span class="avatar avatar-fallback">${escapeHtml(input.user.login.slice(0, 1).toUpperCase())}</span>`}
        <span class="rail-login">${escapeHtml(input.user.login)}</span>
        <form method="post" action="/auth/logout" class="inline">${input.csrf ? csrfField(input.csrf) : ''}<button class="link-btn" type="submit">Sign out</button></form>
      </div>`
    : '';
  const flash = input.flash
    ? `<div class="flash flash-${input.flashTone ?? 'ok'}" role="status">${escapeHtml(input.flash)}</div>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.title)} · DriftLock</title>
<link rel="stylesheet" href="/assets/app.css">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
${input.csrf ? `<meta name="csrf-token" content="${escapeHtml(input.csrf)}">` : ''}
</head>
<body${input.csrf ? ` data-csrf="${escapeHtml(input.csrf)}"` : ''}>
<a class="skip" href="#main">Skip to content</a>
<div class="app">
  <aside class="rail">
    <a class="brand" href="/" aria-label="DriftLock home">
      <span class="brand-mark" aria-hidden="true"><span></span><span></span></span>
      <span class="brand-name">DriftLock</span>
    </a>
    <nav class="nav" aria-label="Primary">${nav}</nav>
    <div class="rail-foot">
      <div class="rail-env"><span class="dot ${input.githubReady ? 'dot-ok' : 'dot-muted'}"></span>${input.githubReady ? 'GitHub App connected' : 'GitHub not configured'}</div>
      ${input.localMode ? '<div class="rail-env"><span class="dot dot-info"></span>Local mode</div>' : ''}
      ${user}
    </div>
  </aside>
  <main class="main" id="main">
    ${flash}
    ${input.content}
  </main>
</div>
<script src="/assets/app.js" defer></script>
</body>
</html>`;
}

export interface DiffLine {
  kind: 'add' | 'del' | 'context' | 'meta';
  text: string;
}

/** Minimal unified-diff viewer: escapes every line, colors by prefix only. */
export function renderDiff(patch: string): string {
  if (patch.trim().length === 0) return `<div class="muted">No diff was captured.</div>`;
  const lines = patch.split('\n').slice(0, 1200).map((line): DiffLine => {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) {
      return { kind: 'meta', text: line };
    }
    if (line.startsWith('+')) return { kind: 'add', text: line };
    if (line.startsWith('-')) return { kind: 'del', text: line };
    return { kind: 'context', text: line };
  });
  const body = lines.map((line) => `<span class="diff-line diff-${line.kind}">${escapeHtml(line.text) || ' '}</span>`).join('');
  return `<div class="diff" role="region" aria-label="Proposed code changes"><pre>${body}</pre></div>`;
}

export function jobPanel(jobId: string | null, label: string): string {
  if (!jobId) return '';
  return `<div class="job" data-job="${escapeHtml(jobId)}" data-job-reload="1">
    <div class="job-row"><span class="job-label">${escapeHtml(label)}</span><span class="job-status" data-job-message>running…</span></div>
    <div class="progress"><span class="progress-bar" data-job-bar style="width:0%"></span></div>
    <div class="job-meta" data-job-progress>0%</div>
  </div>`;
}

export function statusDot(kind: 'ok' | 'warn' | 'danger' | 'muted' | 'info'): string {
  return `<span class="dot dot-${kind}"></span>`;
}
