import { useMemo, type ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { DashboardResponse, RepoDto } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { cleanText, formatInterval, timeAgo } from '../hooks/format.ts';
import { hashQuery } from '../hooks/useHashRoute.ts';
import { useAppState } from '../state/store.ts';
import { Button, EmptyState, LoadingBlock, Notice, PageHead, Panel, SectionHead, StatFigure } from '../components/AppUi.tsx';
import { ClassChip, SeverityChip, StatusChip, SyncChip } from '../components/StatusChip.tsx';
import { PixelMark } from '../components/PixelMark.tsx';

/**
 * Overview: the operational centre.
 *
 * Redesigned as a dense, console-like dashboard: a status banner, a metrics
 * band, an attention queue, and the watch surface below it. Every section uses
 * the existing token set and primitives so dark/light themes swap
 * without re-rendering.
 */
export function OverviewPage({ path }: { path: string }): ReactNode {
  const { tick, health } = useAppState();
  const localReposEnabled = Boolean(health?.localReposEnabled);
  const { data, error } = useAsync(() => api<DashboardResponse>('/api/v1/dashboard'), [tick]);

  const providerNames = useMemo(() => {
    const names = new Set<string>();
    for (const repo of data?.repos ?? []) {
      for (const provider of repo.providers) names.add(provider);
    }
    return [...names].sort();
  }, [data?.repos]);

  if (error) {
    return (
      <Notice tone="danger" role="alert">
        {error.message}
      </Notice>
    );
  }
  if (!data) {
    return (
      <Panel className="shadow-[var(--shadow-1)]">
        <LoadingBlock rows={6} label="Loading overview" />
      </Panel>
    );
  }

  const counts = data.counts;
  const repos = data.repos;
  const automation = data.automation;
  const aiReady = Boolean(data.agentConfigured);
  const failed = repos.filter((repo) => repo.lastSyncStatus === 'error');
  const degraded = repos.filter((repo) => repo.lastSyncStatus === 'degraded');
  const anyMonitoring = repos.some((repo) => repo.monitoring);

  const attentionItems = data.attention.filter(
    (item) =>
      item.classification === 'affected' ||
      item.investigationStatus === null ||
      item.classification === 'potentially_affected',
  );
  const filter = hashQuery(path).get('attention') || 'all';
  const filtered = attentionItems.filter((item) => {
    if (filter === 'breaking') return item.severity === 'breaking';
    if (filter === 'affected') return item.classification === 'affected';
    if (filter === 'uninvestigated') return item.investigationStatus === null;
    return true;
  });

  const filterLink = (key: string, label: string): ReactNode => (
    <a
      href={`#/?attention=${key}`}
      aria-current={filter === key ? 'true' : undefined}
      className={`rounded-[var(--radius-pill)] border px-3 py-1 text-[11.5px] font-medium no-underline transition-colors ${
        filter === key
          ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--accent-subtle)]'
          : 'border-[var(--border-hairline)] text-[var(--text-tertiary)] hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]'
      }`}
    >
      {label}
    </a>
  );

  let banner: ReactNode;
  if (repos.length === 0) {
    banner = (
      <Panel className="overflow-hidden border-[var(--border-strong)] shadow-[var(--shadow-2)]">
        <div className="grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-[var(--text-tertiary)]">
                getting started
              </span>
            </div>
            <h2 className="mt-3 text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Watch the APIs your code depends on
            </h2>
            <p className="mt-2 max-w-[68ch] text-[13px] leading-[1.65] text-[var(--text-secondary)]">
              Connect a codebase and Inifore discovers which providers it uses, records a baseline of the fields your
              code reads, and watches for contract changes.
            </p>
            <ol className="mt-5 grid gap-4 sm:grid-cols-3">
              {[
                ['Connect', localReposEnabled ? 'Open a folder or link a GitHub repository.' : 'Link a GitHub repository.'],
                ['Configure', aiReady ? 'The agent is configured. Fixes can be prepared.' : 'Add an agent in Settings to enable fixes.'],
                ['Watch', automation.autoSyncMs > 0 ? `Auto-sync every ${formatInterval(automation.autoSyncMs).toLowerCase()}.` : 'Auto-sync is off. Sync manually when you want a check.'],
              ].map(([title, body], index) => (
                <li key={title} className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
                    step {index + 1}
                  </div>
                  <div className="mt-2 text-[14px] font-semibold text-[var(--text-primary)]">{title}</div>
                  <div className="mt-1 text-[12px] leading-[1.55] text-[var(--text-tertiary)]">{body}</div>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex shrink-0 flex-row gap-2">
            {!aiReady ? <Button href="#/settings">Set up agent</Button> : null}
          </div>
        </div>
      </Panel>
    );
  } else if (failed.length > 0) {
    banner = (
      <Notice tone="danger" role="alert">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Last sync failed on {failed.length} repositor{failed.length === 1 ? 'y' : 'ies'}. Open the repository to
            read the error, then run Sync now again.
          </span>
          <Button size="sm" href="#/repos">
            Review repositories
          </Button>
        </div>
      </Notice>
    );
  } else if (counts.needsAttention > 0) {
    banner = (
      <Notice tone="warning">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {counts.needsAttention} change{counts.needsAttention === 1 ? '' : 's'} need attention across{' '}
            {counts.repositories} repositor{counts.repositories === 1 ? 'y' : 'ies'}.
          </span>
          <Button size="sm" href="#/changes">
            Review changes
          </Button>
        </div>
      </Notice>
    );
  } else if (!anyMonitoring) {
    banner = (
      <Notice tone="neutral">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>Monitoring is paused. Resume it per repository to watch providers again. Manual syncs still work.</span>
          <Button size="sm" href="#/repos">
            View repositories
          </Button>
        </div>
      </Notice>
    );
  } else if (degraded.length > 0) {
    banner = (
      <Notice tone="warning">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>A provider source could not be fully checked on the last sync.</span>
          <Button size="sm" href="#/changes">
            View API changes
          </Button>
        </div>
      </Notice>
    );
  } else if (!aiReady) {
    banner = (
      <Notice tone="warning">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Detection is working, but no agent is configured. You will see provider changes without impact analysis or
            fixes.
          </span>
          <Button size="sm" href="#/settings">
            Set up agent
          </Button>
        </div>
      </Notice>
    );
  } else {
    banner = (
      <Notice tone="success">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Watching {counts.providers} provider{counts.providers === 1 ? '' : 's'} across {counts.repositories}{' '}
            repositor{counts.repositories === 1 ? 'y' : 'ies'}
            {automation.autoSyncMs > 0
              ? ` · auto-sync ${formatInterval(automation.autoSyncMs).toLowerCase()}`
              : ' · auto-sync off'}
            {automation.autopilot ? ' · autopilot on' : ''}
          </span>
          <Button size="sm" href="#/changes">
            View API changes
          </Button>
        </div>
      </Notice>
    );
  }

  return (
    <div className="space-y-6">
      <PageHead
        title="Overview"
        sub={
          repos.length
            ? `${counts.providers} providers watched · ${counts.needsAttention} awaiting attention · ${counts.proposedFixes} proven`
            : 'Connect a codebase to start watching its APIs.'
        }
        actions={
          <Button variant="primary" href="#/repos">
            {localReposEnabled ? 'Connect a project' : 'Connect repository'}
          </Button>
        }
      />

      {banner}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
        <Panel flush className="shadow-[var(--shadow-1)]">
          <SectionHead title="Watch surface" meta={`${repos.length} repositories`} />
          <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4 lg:grid-cols-2">
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-4">
              <StatFigure value={counts.changes ?? 0} label="Detected changes" />
            </div>
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-4">
              <StatFigure
                value={counts.breaking ?? 0}
                label="Breaking"
                tone={counts.breaking ? 'danger' : 'neutral'}
              />
            </div>
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-4">
              <StatFigure
                value={counts.proposedFixes ?? 0}
                label="Proven fixes"
                tone={counts.proposedFixes ? 'success' : 'neutral'}
              />
            </div>
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-4">
              <StatFigure
                value={counts.openPullRequests ?? 0}
                label="Open pull requests"
                tone={counts.openPullRequests ? 'accent' : 'neutral'}
              />
            </div>
          </div>
          {providerNames.length ? (
            <div className="border-t border-[var(--border-hairline)] px-5 py-4">
              <div className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
                providers watched
              </div>
              <div className="flex flex-wrap gap-2">
                {providerNames.map((provider) => (
                  <span
                    key={provider}
                    className="inline-flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-2 py-1.5 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <PixelMark name={provider} size={16} color="var(--data)" />
                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">{provider}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </Panel>

        <Panel flush className="shadow-[var(--shadow-1)]">
          <SectionHead
            title="Needs attention"
            meta={`${filtered.length} of ${attentionItems.length}`}
            actions={
              <a href="#/changes" className="text-[11.5px] font-medium text-[var(--text-tertiary)] no-underline hover:text-[var(--text-primary)]">
                All changes
              </a>
            }
          />
          <div className="flex flex-wrap gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
            {filterLink('all', 'All')}
            {filterLink('breaking', 'Breaking')}
            {filterLink('affected', 'Affects my code')}
            {filterLink('uninvestigated', 'Not investigated')}
          </div>
          {filtered.length === 0 ? (
            <EmptyState
              label="Nothing needs attention"
              body="No change matches this filter. Switch filters, or view the full list of detected changes."
            />
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {filtered.slice(0, 6).map((item) => (
                <li
                  key={item.id}
                  className="grid gap-2 px-5 py-4 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                >
                  <div className="min-w-0">
                    <a
                      href={`#/changes/${encodeURIComponent(item.id)}`}
                      className="block truncate text-[13.5px] font-semibold text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
                    >
                      {item.headline}
                    </a>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--text-tertiary)]">
                      <span className="font-mono">{item.repoFullName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <PixelMark name={item.provider} size={12} color="var(--text-tertiary)" />
                        {item.provider}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{cleanText(item.changeLine, 80)}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <SeverityChip severity={item.severity} />
                    <ClassChip classification={item.classification} />
                    <span className="text-[11px] text-[var(--text-tertiary)]">{timeAgo(item.detectedAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Panel flush className="shadow-[var(--shadow-1)]">
          <SectionHead
            title="Monitored repositories"
            meta="baseline stored per repository"
            actions={
              <a href="#/repos" className="text-[11.5px] font-medium text-[var(--text-tertiary)] no-underline hover:text-[var(--text-primary)]">
                Manage
              </a>
            }
          />
          {repos.length === 0 ? (
            <EmptyState
              label="No repositories connected"
              body="Connect a local folder or a GitHub repository to start watching its provider APIs."
              action={
                <Button variant="primary" href="#/repos">
                  Connect repository
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {repos.map((repo) => (
                <RepoRow key={repo.id} repo={repo} />
              ))}
            </ul>
          )}
        </Panel>

        <div className="grid content-start gap-6">
          {data.provenFixes.length > 0 ? (
            <Panel flush className="shadow-[var(--shadow-1)]">
              <SectionHead
                title="Latest proven fixes"
                actions={
                  <a href="#/changes?filter=proven" className="text-[11.5px] font-medium text-[var(--text-tertiary)] no-underline hover:text-[var(--text-primary)]">
                    All proven
                  </a>
                }
              />
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data.provenFixes.slice(0, 3).map((item) => (
                  <li key={item.id} className="px-5 py-4 transition-colors hover:bg-[var(--surface-overlay)]">
                    <a
                      href={`#/changes/${encodeURIComponent(item.id)}`}
                      className="block truncate text-[13px] font-semibold text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
                    >
                      {item.headline}
                    </a>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-tertiary)]">
                      <span className="font-mono">{item.repoFullName}</span>
                      {item.hasPr ? <span className="font-medium text-[var(--success)]">pull request opened</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Recent activity" meta="background jobs" />
            {data.jobs.length === 0 ? (
              <EmptyState
                label="No jobs have run yet"
                body="Jobs appear here when a sync, investigation, remediation, or pull request runs on the backend."
              />
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data.jobs.map((job) => (
                  <li key={job.id} className="grid gap-2 px-5 py-4 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {job.type.replace(/_/g, ' ')}
                      </div>
                      <div className="truncate text-[11.5px] text-[var(--text-tertiary)]">
                        {job.message || job.status}
                      </div>
                    </div>
                    <JobStatus status={job.status} progress={job.progress} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** A repository row in the monitored list. */
function RepoRow({ repo }: { repo: RepoDto }): ReactNode {
  return (
    <li className="grid gap-2 px-5 py-4 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
      <div className="min-w-0">
        <a
          href={`#/repos/${encodeURIComponent(repo.id)}`}
          className="block truncate text-[13.5px] font-semibold text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
        >
          {repo.fullName}
        </a>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--text-tertiary)]">
          <span>{repo.source === 'github' ? 'GitHub' : 'Local folder'}</span>
          <span aria-hidden="true">·</span>
          <span>{repo.monitoring ? 'monitoring' : 'paused'}</span>
          {repo.lastSyncStatus && repo.lastSyncStatus !== 'ok' ? (
            <>
              <span aria-hidden="true">·</span>
              <SyncChip status={repo.lastSyncStatus} />
            </>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {repo.breaking > 0 ? (
          <StatusChip label={`${repo.breaking} breaking`} tone="danger" />
        ) : (
          <span className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
            {repo.changes} total
          </span>
        )}
        <span className="text-[11.5px] text-[var(--text-tertiary)]">{timeAgo(repo.lastSyncedAt)}</span>
      </div>
    </li>
  );
}

/** A job's status, with a progress bar when it is running. */
function JobStatus({ status, progress }: { status: string; progress: number }): ReactNode {
  if (status === 'running') {
    return (
      <span className="flex items-center gap-2">
        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
          <span
            className="block h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
            style={{ width: `${Math.max(4, progress)}%` }}
          />
        </span>
        <span className="text-[11.5px] tabular-nums text-[var(--text-tertiary)]">{progress}%</span>
      </span>
    );
  }
  const tone =
    status === 'succeeded' ? 'success' : status === 'failed' ? 'danger' : status === 'running' ? 'info' : 'neutral';
  return <StatusChip label={status} tone={tone} />;
}
