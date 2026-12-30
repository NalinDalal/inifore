import type { ReactNode } from 'react';

/**
 * Status vocabulary for the authenticated application.
 *
 * Every semantic state the backend can report, mapped to a tone plus a shape
 * so status never depends on colour alone.
 */

/** Tone families. Each carries a distinct shape in its glyph. */
export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE_COLOR: Record<StatusTone, string> = {
  neutral: 'var(--text-tertiary)',
  info: 'var(--data)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
};

const TONE_BACKGROUND: Record<StatusTone, string> = {
  neutral: 'var(--surface-sunken)',
  info: 'var(--data-subtle)',
  success: 'var(--success-subtle)',
  warning: 'var(--warning-subtle)',
  danger: 'var(--danger-subtle)',
};

/**
 * A status glyph. The shape differs per tone so a reader who cannot separate
 * the colours still reads the state: filled square is danger, hollow square is
 * warning, hollow circle is neutral, diamond is info, and a check is success.
 */
function StatusGlyph({ tone }: { tone: StatusTone }): ReactNode {
  const color = TONE_COLOR[tone];
  if (tone === 'success') {
    return (
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
        <path d="M1.5 4.6 L3.6 6.6 L7.5 2.4" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="square" />
      </svg>
    );
  }
  if (tone === 'info') {
    return (
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
        <path d="M4.5 0.5 L8.5 4.5 L4.5 8.5 L0.5 4.5 Z" fill={color} />
      </svg>
    );
  }
  if (tone === 'danger') {
    return (
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
        <rect x="1" y="1" width="7" height="7" fill={color} />
      </svg>
    );
  }
  if (tone === 'warning') {
    return (
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
        <rect x="1.25" y="1.25" width="6.5" height="6.5" fill="none" stroke={color} strokeWidth="1.5" />
      </svg>
    );
  }
  return (
    <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
      <circle cx="4.5" cy="4.5" r="3.25" fill="none" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

/** A status chip: glyph, label, and an accessible tone name. */
export function StatusChip({
  label,
  tone = 'neutral',
  detail,
}: {
  label: string;
  tone?: StatusTone;
  detail?: string;
}): ReactNode {
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] border px-2 py-[2px] text-[11.5px] font-medium leading-[16px]"
      style={{
        color: TONE_COLOR[tone],
        background: TONE_BACKGROUND[tone],
        borderColor: `color-mix(in srgb, ${TONE_COLOR[tone]} 34%, transparent)`,
      }}
      title={detail}
    >
      <StatusGlyph tone={tone} />
      {label}
    </span>
  );
}

/** Severity of a provider change. */
export function SeverityChip({ severity }: { severity: string }): ReactNode {
  if (severity === 'breaking') return <StatusChip label="breaking" tone="danger" />;
  if (severity === 'warning') return <StatusChip label="warning" tone="warning" />;
  return <StatusChip label="info" tone="neutral" />;
}

/** Investigation classification of a change. */
export function ClassChip({ classification }: { classification: string | null }): ReactNode {
  if (classification === 'affected') return <StatusChip label="affects your code" tone="danger" />;
  if (classification === 'potentially_affected') return <StatusChip label="needs review" tone="warning" />;
  if (classification === 'not_affected') return <StatusChip label="no impact" tone="success" />;
  return <StatusChip label="not investigated" tone="neutral" />;
}

/** Remediation status. */
export function RemediationChip({ status }: { status: string }): ReactNode {
  if (status === 'proven') return <StatusChip label="proven" tone="success" />;
  if (status === 'not_proven') return <StatusChip label="not proven" tone="warning" />;
  if (status === 'failed') return <StatusChip label="failed" tone="danger" />;
  if (status === 'running' || status === 'verifying' || status === 'queued') {
    return <StatusChip label={status} tone="info" />;
  }
  return <StatusChip label={status} tone="neutral" />;
}

/** Sync status of a repository. */
export function SyncChip({ status }: { status: string | null }): ReactNode {
  if (status === 'error') return <StatusChip label="sync failed" tone="danger" />;
  if (status === 'degraded') return <StatusChip label="sync degraded" tone="warning" />;
  if (status === 'ok') return <StatusChip label="synced" tone="success" />;
  return <StatusChip label="never synced" tone="neutral" />;
}

/** Background job status. */
export function JobChip({ status }: { status: string }): ReactNode {
  if (status === 'succeeded') return <StatusChip label={status} tone="success" />;
  if (status === 'failed') return <StatusChip label={status} tone="danger" />;
  if (status === 'running') return <StatusChip label="running" tone="info" />;
  if (status === 'cancelled') return <StatusChip label={status} tone="neutral" />;
  return <StatusChip label={status} tone="warning" />;
}

/** Pull request state as reported by GitHub. */
export function PullStateChip({ state, status }: { state: string | null; status: string }): ReactNode {
  if (state === 'merged') return <StatusChip label="merged" tone="success" />;
  if (state === 'closed') return <StatusChip label="closed" tone="neutral" />;
  if (state === 'open') return <StatusChip label="open" tone="info" />;
  if (status === 'failed') return <StatusChip label="failed" tone="danger" />;
  return <StatusChip label={status} tone="neutral" />;
}

/**
 * A small provenance label. States where a claim came from, so a reader knows
 * whether it was measured or inferred.
 */
export function Provenance({
  kind,
  children,
}: {
  kind: 'measured' | 'inferred' | 'unverified';
  children: ReactNode;
}): ReactNode {
  const color =
    kind === 'measured' ? 'var(--success)' : kind === 'inferred' ? 'var(--data)' : 'var(--warning)';
  return (
    <span
      className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em]"
      style={{ color }}
    >
      {children}
    </span>
  );
}
