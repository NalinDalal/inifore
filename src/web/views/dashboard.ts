import type { JobRow } from '../db.ts';
import type { DashboardCounts, DriftListItem, RepoSummary } from '../queries.ts';
import { badge, classificationBadge, escapeHtml, jobPanel, pageHeader, severityBadge, stat, timeAgo } from './layout.ts';
import { driftChangeLine, driftHeadline, jobStatus, jobTypeLabel, providerChips } from './common.ts';

export interface DashboardInput {
  counts: DashboardCounts;
  repos: RepoSummary[];
  drift: DriftListItem[];
  jobs: JobRow[];
  csrf: string;
  githubReady: boolean;
  githubMissing: string[];
  activeJob: JobRow | null;
}

export function renderDashboard(input: DashboardInput): string {
  const attention = input.drift.filter((item) =>
    item.classification === 'affected'
    || item.investigationStatus === null
    || item.classification === 'potentially_affected'
    || item.investigationStatus === 'needs_review');

  const onboarding = input.repos.length === 0 ? `
    <div class="panel section">
      <div class="panel-head"><h2>Set up drift monitoring</h2></div>
      <div class="panel-body">
        <p class="muted small" style="margin-bottom:16px">DriftLock needs one repository and one provider. Nothing is simulated: the first sync stores a real baseline, and later syncs compare against it.</p>
        <ol class="setup-list">
          <li><span class="setup-num">1</span><div><div class="list-title">Connect a repository</div><div class="list-meta">${input.githubReady ? 'Install the GitHub App and choose repositories.' : 'GitHub is not configured yet. You can connect a local checkout while setting up.'}</div></div></li>
          <li><span class="setup-num">2</span><div><div class="list-title">Run the first sync</div><div class="list-meta">DriftLock scans API usage, captures call-site contracts and stores the provider baseline.</div></div></li>
          <li><span class="setup-num">3</span><div><div class="list-title">Wait for a real provider change</div><div class="list-meta">Detected changes appear here with impacted files and evidence. Nothing is fabricated.</div></div></li>
        </ol>
        <div class="actions-row" style="margin-top:18px">
          <a class="btn btn-primary" href="/repos">Connect a repository</a>
          <a class="btn" href="/settings">Configure the agent</a>
        </div>
      </div>
    </div>` : '';

  const attentionRows = attention.length === 0
    ? `<div class="panel-body"><p class="muted small">Nothing needs attention. Breaking changes and unresolved investigations will appear here.</p></div>`
    : `<div class="list">${attention.slice(0, 6).map((item) => `
        <div class="list-row">
          <div class="list-main">
            <div class="list-title"><a href="/changes/${escapeHtml(item.drift.id)}">${escapeHtml(driftHeadline(item.drift))}</a></div>
            <div class="list-meta"><span class="mono">${escapeHtml(item.repo.full_name)}</span> · ${escapeHtml(item.drift.provider)} · ${escapeHtml(driftChangeLine(item.drift))}</div>
          </div>
          <div class="actions-row nowrap">
            ${severityBadge(item.drift.severity)}
            ${classificationBadge(item.classification)}
            <span class="tiny muted nowrap">${escapeHtml(timeAgo(item.drift.detected_at))}</span>
          </div>
        </div>`).join('')}</div>`;

  const repoRows = input.repos.length === 0
    ? `<div class="panel-body"><p class="muted small">No repositories connected.</p></div>`
    : `<div class="table-wrap"><table>
        <thead><tr><th>Repository</th><th>Providers</th><th>Last sync</th><th class="right">Changes</th><th></th></tr></thead>
        <tbody>${input.repos.map((summary) => `
          <tr>
            <td><div class="primary"><a href="/repos/${escapeHtml(summary.repo.id)}">${escapeHtml(summary.repo.full_name)}</a></div><div class="secondary">${summary.repo.source === 'github' ? 'GitHub' : 'Local checkout'} · ${summary.repo.monitoring === 1 ? 'monitoring on' : 'monitoring paused'}</div></td>
            <td>${providerChips(summary.providers)}</td>
            <td class="secondary nowrap">${escapeHtml(timeAgo(summary.repo.last_synced_at))}${summary.repo.last_sync_status === 'degraded' ? ` ${badge('degraded', 'warn')}` : ''}</td>
            <td class="right">${summary.breaking > 0 ? `<span class="danger-text strong">${summary.breaking}</span> breaking` : `${summary.changes} total`}</td>
            <td class="right"><form method="post" action="/repos/${escapeHtml(summary.repo.id)}/sync" class="inline" data-busy><input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}"><button class="btn btn-sm" type="submit">Sync</button></form></td>
          </tr>`).join('')}</tbody>
      </table></div>`;

  const jobRows = input.jobs.length === 0
    ? `<div class="panel-body"><p class="muted small">No jobs have run yet.</p></div>`
    : `<div class="list">${input.jobs.slice(0, 6).map((job) => {
      const status = jobStatus(job);
      return `<div class="list-row">
        <div class="list-main">
          <div class="list-title">${escapeHtml(jobTypeLabel(job.type))}</div>
          <div class="list-meta">${escapeHtml(job.message || 'queued')}</div>
        </div>
        <div class="actions-row nowrap">${badge(status.label, status.tone)}<span class="tiny muted nowrap">${escapeHtml(timeAgo(job.created_at))}</span></div>
      </div>`;
    }).join('')}</div>`;

  return `${pageHeader({
    title: 'Overview',
    subtitle: input.repos.length === 0
      ? 'A drift detection and verified remediation workspace. Start by connecting a repository.'
      : undefined,
    actions: `<a class="btn btn-primary" href="/repos">Connect repository</a>`,
  })}
  ${input.activeJob ? jobPanel(input.activeJob.id, jobTypeLabel(input.activeJob.type)) : ''}
  ${onboarding}
  <div class="stats">
    ${stat('Connected repositories', input.counts.repositories, '/repos')}
    ${stat('Monitored providers', input.counts.providers)}
    ${stat('Detected changes', input.counts.changes, '/changes')}
    ${stat('Needs attention', input.counts.needsAttention, '/changes?filter=attention')}
    ${stat('Investigations running', input.counts.runningInvestigations)}
    ${stat('Proven fixes', input.counts.proposedFixes, '/changes?filter=proven')}
    ${stat('Open pull requests', input.counts.openPullRequests, '/prs')}
    ${stat('Breaking changes', input.counts.breaking, '/changes?filter=breaking')}
  </div>
  <div class="detail-grid">
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Needs attention</h2><a class="small" href="/changes">All changes</a></div>
        ${attentionRows}
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Monitored repositories</h2><span class="tiny muted">Baseline is stored per repository</span></div>
        ${repoRows}
      </section>
    </div>
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Recent jobs</h2></div>
        ${jobRows}
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Pipeline</h2></div>
        <div class="panel-body small muted" style="display:grid;gap:7px">
          <div><span class="strong" style="color:var(--ink)">1.</span> Provider evidence is fetched and diffed deterministically.</div>
          <div><span class="strong" style="color:var(--ink)">2.</span> An external agent investigates impact; DriftLock validates the decision.</div>
          <div><span class="strong" style="color:var(--ink)">3.</span> Only <span class="strong" style="color:var(--ink)">affected</span> unlocks remediation.</div>
          <div><span class="strong" style="color:var(--ink)">4.</span> Red / green / conformance gates must pass before a PR is proposed.</div>
          <div style="padding-top:6px"><a href="/settings">Review configuration →</a></div>
        </div>
      </section>
      ${input.githubMissing.length > 0 ? `<section class="panel"><div class="panel-head"><h2>GitHub not configured</h2></div><div class="panel-body small"><p class="muted">Missing: <span class="mono">${input.githubMissing.map(escapeHtml).join(', ')}</span></p><p style="margin-top:8px"><a href="/settings">Setup instructions →</a></p></div></section>` : ''}
      <div class="footer-note">All times are UTC. Evidence is stored with content hashes; agent output is never trusted as proof.</div>
    </div>
  </div>
  `;
}
