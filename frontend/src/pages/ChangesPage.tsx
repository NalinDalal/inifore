import type { ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { ChangesResponse, DriftListItem } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { cleanText, timeAgo } from '../hooks/format.ts';
import { hashQuery } from '../hooks/useHashRoute.ts';
import { useAppState } from '../state/store.ts';
import { Button, EmptyState, LoadingBlock, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';
import { ClassChip, RemediationChip, SeverityChip, StatusChip } from '../components/StatusChip.tsx';
import { PixelMark } from '../components/PixelMark.tsx';

/** Filter tabs offered above the change list. */
const CHANGE_FILTERS: Array<[string, string]> = [
  ['all', 'All'],
  ['breaking', 'Breaking'],
  ['attention', 'Needs review'],
  ['affected', 'Affected'],
  ['not_affected', 'Not affected'],
  ['proven', 'Proven'],
];

/** Empty-state copy per filter, so an empty tab still explains itself. */
const EMPTY_TEXT: Record<string, string> = {
  all: 'No provider change has been observed yet. That is expected until a provider publishes a change. Inifore checks automatically when auto-sync is on.',
  breaking: 'No breaking changes. Warning and info changes may still appear under All.',
  affected: 'No investigated change currently affects your code.',
  not_affected: 'No change has been investigated and cleared as harmless yet.',
  attention: 'Nothing needs review. New detections appear here until classified.',
  proven: 'No proven fixes yet. A fix appears here only after it passes all proof gates.',
};

/**
 * The change list.
 *
 * A dense table on desktop that becomes stacked rows on mobile. Severity and
 * impact sit in separate columns because they answer different questions: a
 * breaking upstream change can still be harmless here.
 */
export function ChangesPage({ path }: { path: string }): ReactNode {
  const { tick } = useAppState();
  const filter = hashQuery(path).get('filter') || 'all';
  const { data, error } = useAsync(
    () => api<ChangesResponse>(`/api/v1/changes?filter=${encodeURIComponent(filter)}&limit=200`),
    [tick, filter],
  );

  if (error) {
    return (
      <Notice tone="danger" role="alert">
        {error.message}
      </Notice>
    );
  }
  if (!data) {
    return (
      <Panel>
        <LoadingBlock rows={6} label="Loading changes" />
      </Panel>
    );
  }

  const items = data.items ?? [];
  const breakingCount = items.filter((item) => item.severity === 'breaking').length;
  const affectedCount = items.filter((item) => item.classification === 'affected').length;
  const provenCount = items.filter((item) => item.remediationStatus === 'proven').length;

  return (
    <>
      <PageHead
        title="API changes"
        sub="Provider contract changes, matched against the call sites found in your repositories. Severity and impact are separate: a breaking upstream change can still be harmless here."
      />

      <Panel flush className="mb-6 shadow-[var(--shadow-1)]">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
          <SummaryFigure value={items.length} label="shown" />
          <SummaryFigure value={breakingCount} label="breaking" tone={breakingCount ? 'danger' : 'neutral'} />
          <SummaryFigure value={affectedCount} label="affects your code" tone={affectedCount ? 'warning' : 'neutral'} />
          <SummaryFigure value={provenCount} label="proven fixes" tone={provenCount ? 'success' : 'neutral'} />
          <div className="ml-auto flex flex-wrap gap-1.5">
            {CHANGE_FILTERS.map(([key, label]) => (
              <a
                key={key}
                href={`#/changes?filter=${key}`}
                aria-current={filter === key ? 'true' : undefined}
                className={`rounded-[var(--radius-pill)] border px-2.5 py-[3px] text-[11.5px] no-underline transition-colors ${
                  filter === key
                    ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] text-[var(--text-tertiary)] hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {label}
              </a>
            ))}
          </div>
        </div>
      </Panel>

      <Panel flush className="shadow-[var(--shadow-1)]">
        <SectionHead title="Detected changes" meta={`${items.length} rows`} />
        {items.length === 0 ? (
          <EmptyState
            label="No changes here"
            body={EMPTY_TEXT[filter] ?? 'No provider change has been observed yet.'}
            action={
              <Button href="#/repos">
                View repositories
              </Button>
            }
          />
        ) : (
          <>
            {/* Desktop: a dense table. */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Change
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Repository
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Provider
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Severity
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Impact
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Fix
                    </th>
                    <th className="border-b border-[var(--border-hairline)] bg-[var(--surface-inset)] px-4 py-2 text-right text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                      Detected
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <ChangeRow key={item.id} item={item} />
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile: stacked rows. */}
            <ul className="divide-y divide-[var(--border-hairline)] sm:hidden">
              {items.map((item) => (
                <ChangeCard key={item.id} item={item} />
              ))}
            </ul>
          </>
        )}
      </Panel>
    </>
  );
}

/** A small figure in the summary strip. */
function SummaryFigure({
  value,
  label,
  tone = 'neutral',
}: {
  value: number;
  label: string;
  tone?: 'neutral' | 'danger' | 'warning' | 'success';
}): ReactNode {
  const color =
    tone === 'danger'
      ? 'var(--danger)'
      : tone === 'warning'
        ? 'var(--warning)'
        : tone === 'success'
          ? 'var(--success)'
          : 'var(--text-primary)';
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-[16px] font-semibold tabular-nums" style={{ color }}>
        {value}
      </span>
      <span className="text-[11.5px] text-[var(--text-tertiary)]">{label}</span>
    </span>
  );
}

function ChangeRow({ item }: { item: DriftListItem }): ReactNode {
  return (
    <tr className="transition-colors hover:bg-[var(--surface-overlay)]">
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <a
          href={`#/changes/${encodeURIComponent(item.id)}`}
          className="block max-w-[46ch] truncate text-[12.5px] font-medium text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
          title={item.headline}
        >
          {item.headline}
        </a>
        <span className="mt-0.5 block max-w-[46ch] truncate text-[11.5px] text-[var(--text-tertiary)]">
          {cleanText(item.changeLine, 110)}
        </span>
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <a
          href={`#/repos/${encodeURIComponent(item.repoId)}`}
          className="font-mono text-[11.5px] text-[var(--text-secondary)] no-underline hover:text-[var(--accent-text)]"
        >
          {item.repoFullName}
        </a>
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <span className="inline-flex items-center gap-1.5">
          <PixelMark name={item.provider} size={14} color="var(--data)" />
          <span className="text-[12px] text-[var(--text-secondary)]">{item.provider}</span>
        </span>
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <SeverityChip severity={item.severity} />
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <div className="flex flex-col items-start gap-1">
          <ClassChip classification={item.classification} />
          {item.investigationStatus === 'running' ? (
            <StatusChip label="investigating" tone="info" />
          ) : null}
          {item.classification === 'affected' ? (
            <span className="text-[11px] tabular-nums text-[var(--text-tertiary)]">
              {item.impactCount} call site{item.impactCount === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 align-top">
        <div className="flex flex-col items-start gap-1">
          {item.remediationStatus ? (
            <RemediationChip status={item.remediationStatus} />
          ) : (
            <span className="text-[11.5px] text-[var(--text-tertiary)]">not started</span>
          )}
          {item.hasPr ? <StatusChip label="pull request" tone="info" /> : null}
        </div>
      </td>
      <td className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-right align-top text-[11.5px] text-[var(--text-tertiary)]">
        {timeAgo(item.detectedAt)}
      </td>
    </tr>
  );
}

/** The mobile form of a change row. */
function ChangeCard({ item }: { item: DriftListItem }): ReactNode {
  return (
    <li className="px-4 py-3">
      <a
        href={`#/changes/${encodeURIComponent(item.id)}`}
        className="block text-[13px] font-medium text-[var(--text-primary)] no-underline"
      >
        {item.headline}
      </a>
      <p className="mt-1 text-[11.5px] leading-[1.55] text-[var(--text-tertiary)]">
        {cleanText(item.changeLine, 140)}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <SeverityChip severity={item.severity} />
        <ClassChip classification={item.classification} />
        {item.remediationStatus ? <RemediationChip status={item.remediationStatus} /> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-tertiary)]">
        <span className="font-mono">{item.repoFullName}</span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex items-center gap-1">
          <PixelMark name={item.provider} size={12} color="var(--text-tertiary)" />
          {item.provider}
        </span>
        <span aria-hidden="true">·</span>
        <span>{timeAgo(item.detectedAt)}</span>
      </div>
    </li>
  );
}
