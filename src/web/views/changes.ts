import type { DriftListItem } from '../queries.ts';
import { badge, classificationBadge, escapeHtml, pageHeader, severityBadge, timeAgo, formatTime } from './layout.ts';
import { driftChangeLine, driftHeadline, providerChips } from './common.ts';

export interface ChangesInput {
  items: DriftListItem[];
  filter: string;
  csrf: string;
  repositories: number;
}

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'breaking', label: 'Breaking' },
  { key: 'needs_review', label: 'Needs review' },
  { key: 'affected', label: 'Affected' },
  { key: 'not_affected', label: 'Not affected' },
  { key: 'proven', label: 'Proven' },
];

export function renderChanges(input: ChangesInput): string {
  const tabs = FILTERS.map((filter) => `<a href="/changes${filter.key === 'all' ? '' : `?filter=${filter.key}`}" class="${input.filter === filter.key ? 'is-active' : ''}">${filter.label}</a>`).join('');

  if (input.repositories === 0) {
    return `${pageHeader({ title: 'API changes', subtitle: 'Every detected provider change is listed here with its evidence and impact.' })}
      <div class="empty">
        <div class="empty-title">No repositories connected</div>
        <div class="empty-body">Connect a repository and run a sync. DriftLock stores the provider baseline, then reports only genuine differences on later syncs.</div>
        <a class="btn btn-primary" href="/repos">Connect a repository</a>
      </div>`;
  }

  const body = input.items.length === 0
    ? `<div class="empty">
        <div class="empty-title">No changes detected</div>
        <div class="empty-body">No provider change has been observed for these repositories. That is the expected state until a provider publishes a change: an empty feed means the baseline still matches.</div>
        <a class="btn" href="/repos">Run a sync</a>
      </div>`
    : `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Change</th><th>Repository</th><th>Provider</th><th>Severity</th><th>Impact</th><th>Fix</th><th class="right">Detected</th></tr></thead>
        <tbody>${input.items.map((item) => {
          const fix = item.remediationStatus === null
            ? '<span class="muted small">—</span>'
            : item.remediationStatus === 'proven'
              ? badge('proven', 'ok')
              : item.remediationStatus === 'not_proven'
                ? badge('not proven', 'warn')
                : badge(item.remediationStatus, item.remediationStatus === 'failed' ? 'danger' : 'info');
          return `<tr>
            <td>
              <div class="primary"><a href="/changes/${escapeHtml(item.drift.id)}">${escapeHtml(driftHeadline(item.drift))}</a></div>
              <div class="secondary">${escapeHtml(driftChangeLine(item.drift))}</div>
            </td>
            <td><span class="mono small">${escapeHtml(item.repo.full_name)}</span></td>
            <td>${badge(item.drift.provider, 'neutral')}</td>
            <td>${severityBadge(item.drift.severity)}</td>
            <td>${classificationBadge(item.classification)}${item.investigationStatus === 'running' ? ` ${badge('investigating', 'info')}` : ''}</td>
            <td>${fix}${item.hasPr ? ` ${badge('PR', 'info')}` : ''}</td>
            <td class="right secondary nowrap">${escapeHtml(timeAgo(item.drift.detected_at))}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div></div>`;

  return `${pageHeader({
    title: 'API changes',
    subtitle: 'Deterministic provider-contract changes, matched against the call sites DriftLock found in each repository.',
  })}
  <div class="segmented">${tabs}</div>
  ${body}
  <p class="footer-note">${input.items.length} change${input.items.length === 1 ? '' : 's'} shown. Severity and impact are separate: a breaking upstream change can still be harmless to this repository.</p>`;
}

export function renderChangesForRepo(items: DriftListItem[], repoName: string): string {
  if (items.length === 0) {
    return `<div class="panel-body"><p class="muted small">No provider changes detected for ${escapeHtml(repoName)} yet. The stored baseline still matches the provider.</p></div>`;
  }
  return `<div class="list">${items.slice(0, 10).map((item) => `<div class="list-row">
    <div class="list-main">
      <div class="list-title"><a href="/changes/${escapeHtml(item.drift.id)}">${escapeHtml(driftHeadline(item.drift))}</a></div>
      <div class="list-meta">${escapeHtml(item.drift.provider)} · ${escapeHtml(driftChangeLine(item.drift))}</div>
    </div>
    <div class="actions-row nowrap">${severityBadge(item.drift.severity)}${classificationBadge(item.classification)}<span class="tiny muted nowrap">${escapeHtml(timeAgo(item.drift.detected_at))}</span></div>
  </div>`).join('')}</div>`;
}

export { providerChips, formatTime };
