import type { ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { PullDto, PullsResponse } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { cleanText, timeAgo } from '../hooks/format.ts';
import { useAppState } from '../state/store.ts';
import { EmptyState, LoadingBlock, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';
import { PullStateChip } from '../components/StatusChip.tsx';

/**
 * Draft pull requests opened from proven fixes.
 *
 * Failed rows stay visible with the GitHub error, so a permissions or branch
 * problem is never hidden behind an empty list.
 */
export function PullsPage(): ReactNode {
  const { tick } = useAppState();
  const { data, error } = useAsync(() => api<PullsResponse>('/api/v1/pulls'), [tick]);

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
        <LoadingBlock rows={4} label="Loading pull requests" />
      </Panel>
    );
  }

  const rows = data.pulls ?? [];
  const failed = rows.filter((pull) => pull.status === 'failed');

  return (
    <>
      <PageHead
        title="Pull requests"
        sub="Draft pull requests created from proven fixes. Merging stays a human action in GitHub."
      />

      {failed.length > 0 ? (
        <div className="mb-6 shadow-[var(--shadow-1)]">
          <Notice tone="danger" role="alert">
            {failed.length} pull request{failed.length === 1 ? '' : 's'} failed to open. The GitHub error is listed on
            each row below.
          </Notice>
        </div>
      ) : null}

      <Panel flush className="shadow-[var(--shadow-1)]">
        <SectionHead title="Draft pull requests" meta={`${rows.length} rows`} />
        {rows.length === 0 ? (
          <EmptyState
            label="No pull requests yet"
            body="A pull request is only opened from a proven fix. Detection, investigation, and proof come first."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {rows.map((pull) => (
              <PullRow key={pull.id} pull={pull} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function PullRow({ pull }: { pull: PullDto }): ReactNode {
  return (
    <li className="px-4 py-3">
      <div className="grid gap-1.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:items-start lg:gap-4">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium">
            {pull.url ? (
              <a
                href={pull.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-[var(--accent-text)] no-underline hover:underline"
              >
                #{pull.number ?? ''} on GitHub
              </a>
            ) : (
              <span className="text-[var(--text-primary)]">{pull.branch || 'pull request'}</span>
            )}
          </div>
          {pull.title ? (
            <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-tertiary)]">{pull.title}</div>
          ) : null}
          {pull.status === 'created' ? (
            <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
              Created from a fix that passed every proof gate.
            </div>
          ) : null}
        </div>

        <div className="min-w-0 text-[11.5px]">
          <a
            href={`#/repos/${encodeURIComponent(pull.repoId)}`}
            className="font-mono text-[var(--text-secondary)] no-underline hover:text-[var(--accent-text)]"
          >
            {pull.repoFullName}
          </a>
          <div className="mt-0.5 truncate text-[var(--text-tertiary)]" title={cleanText(pull.summary, 120)}>
            <a href={`#/changes/${encodeURIComponent(pull.driftId)}`} className="no-underline hover:text-[var(--accent-text)]">
              {cleanText(pull.summary, 90)}
            </a>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 lg:justify-end">
          <PullStateChip state={pull.state} status={pull.status} />
          <span className="text-[11.5px] text-[var(--text-tertiary)]">{timeAgo(pull.updatedAt)}</span>
        </div>
      </div>

      {pull.error || pull.branch ? (
        <details className="mt-2 group">
          <summary className="inline-flex min-h-8 cursor-pointer list-none items-center text-[11.5px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
            <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
              ›
            </span>
            Diagnostics
          </summary>
          <div className="mt-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-3">
            {pull.branch ? (
              <div className="text-[11.5px] text-[var(--text-tertiary)]">
                Branch: <span className="font-mono text-[var(--text-secondary)]">{pull.branch}</span>
              </div>
            ) : null}
            {pull.error ? (
              <div className="mt-1.5 text-[11.5px] leading-[1.6] text-[var(--danger)]">{pull.error}</div>
            ) : null}
            <div className="mt-2">
              <a
                href={`#/changes/${encodeURIComponent(pull.driftId)}`}
                className="text-[11.5px] text-[var(--accent-text)] no-underline hover:underline"
              >
                Open the change and its proof results
              </a>
            </div>
          </div>
        </details>
      ) : null}
    </li>
  );
}
