import type { PullRequestRow, RepoRow } from '../db.ts';
import { badge, emptyState, escapeHtml, pageHeader, timeAgo } from './layout.ts';

export interface PullsInput {
  rows: { pr: PullRequestRow; repo: RepoRow; driftId: string; summary: string }[];
}

export function renderPulls(input: PullsInput): string {
  if (input.rows.length === 0) {
    return `${pageHeader({ title: 'Pull requests', subtitle: 'Draft pull requests DriftLock opened after a fix was proven. The app never merges.' })}
      ${emptyState('No pull requests yet', 'A pull request is only opened from a proven remediation. Detection, investigation and proof all have to happen first.')}`;
  }
  return `${pageHeader({ title: 'Pull requests', subtitle: 'Draft pull requests created from proven remediations. Merging stays a human action in GitHub.' })}
  <section class="panel"><div class="table-wrap"><table>
    <thead><tr><th>Pull request</th><th>Repository</th><th>Change</th><th>Status</th><th>State</th><th class="right">Updated</th></tr></thead>
    <tbody>${input.rows.map((row) => `<tr>
      <td><div class="primary">${row.pr.url ? `<a href="${escapeHtml(row.pr.url)}" target="_blank" rel="noreferrer noopener">#${row.pr.number ?? ''}</a>` : escapeHtml(row.pr.branch ?? 'pull request')}</div><div class="secondary">${escapeHtml(row.pr.title ?? '')}</div></td>
      <td><a class="mono small" href="/repos/${escapeHtml(row.repo.id)}">${escapeHtml(row.repo.full_name)}</a></td>
      <td><a class="small" href="/changes/${escapeHtml(row.driftId)}">${escapeHtml(row.summary.slice(0, 80))}</a></td>
      <td>${badge(row.pr.status, row.pr.status === 'created' ? 'ok' : row.pr.status === 'failed' ? 'danger' : 'info')}</td>
      <td>${row.pr.state ? badge(row.pr.state, row.pr.state === 'merged' ? 'ok' : row.pr.state === 'closed' ? 'neutral' : 'info') : '<span class="muted small">—</span>'}</td>
      <td class="right secondary nowrap">${escapeHtml(timeAgo(row.pr.updated_at))}</td>
    </tr>`).join('')}</tbody>
  </table></div></section>
  <p class="footer-note">Failed rows stay visible with the GitHub error so a permissions or branch problem is not hidden.</p>`;
}
