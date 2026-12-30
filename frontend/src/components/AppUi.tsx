import type { ReactNode } from 'react';

/**
 * Product primitives for the authenticated application.
 *
 * Every surface has a designed empty, loading, and error state. Nothing here
 * invents data: an empty state explains what would appear there and what to
 * do next.
 */

/** Section heading. The product uses small uppercase headings, not display type. */
export function SectionHead({
  title,
  meta,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-2.5">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
          {title}
        </h2>
        {meta ? <span className="text-[11.5px] text-[var(--text-tertiary)]">{meta}</span> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A panel: hairline border, no shadow. Structure comes from the border. */
export function Panel({
  children,
  className = '',
  flush = false,
  id,
}: {
  children: ReactNode;
  className?: string;
  flush?: boolean;
  id?: string;
}): ReactNode {
  return (
    <section
      id={id}
      className={`overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--surface-raised)] ${className}`}
    >
      {flush ? children : <div className="p-4">{children}</div>}
    </section>
  );
}

/** A page header. Title, supporting line, and one primary action. */
export function PageHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
}): ReactNode {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.02em] text-[var(--text-primary)]">
          {title}
        </h1>
        {sub ? <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{sub}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** A statistic figure. Tabular numerals so columns of them align. */
export function StatFigure({
  value,
  label,
  tone = 'neutral',
  hint,
}: {
  value: ReactNode;
  label: string;
  tone?: 'neutral' | 'danger' | 'warning' | 'success' | 'accent';
  hint?: string;
}): ReactNode {
  const color =
    tone === 'danger'
      ? 'var(--danger)'
      : tone === 'warning'
        ? 'var(--warning)'
        : tone === 'success'
          ? 'var(--success)'
          : tone === 'accent'
            ? 'var(--accent)'
            : 'var(--text-primary)';
  return (
    <div className="min-w-0 border-l-2 pl-3" style={{ borderColor: `color-mix(in srgb, ${color} 45%, transparent)` }}>
      <div
        className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] tabular-nums"
        style={{ color }}
      >
        {value}
      </div>
      <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-tertiary)]" title={hint}>
        {label}
      </div>
    </div>
  );
}

/** A button. Primary is Signal Blue and used exactly once per screen. */
export function Button({
  children,
  onClick,
  href,
  variant = 'ghost',
  size = 'md',
  disabled,
  type = 'button',
  title,
  ariaLabel,
  id,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  variant?: 'primary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  type?: 'button' | 'submit';
  title?: string;
  ariaLabel?: string;
  id?: string;
}): ReactNode {
  const height = size === 'lg' ? 'h-[38px]' : size === 'sm' ? 'h-[26px]' : 'h-8';
  const pad = size === 'lg' ? 'px-4 text-[13px]' : size === 'sm' ? 'px-2 text-[11.5px]' : 'px-3 text-[12.5px]';
  const base = `inline-flex ${height} items-center justify-center gap-1.5 rounded-[var(--radius-sm)] font-medium transition-[background-color,color,border-color,transform] duration-[var(--motion-press)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-50 ${pad}`;
  const variantClass =
    variant === 'primary'
      ? 'border border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] hover:border-[var(--accent-hover)]'
      : variant === 'danger'
        ? 'border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-transparent text-[var(--danger)] hover:bg-[var(--danger-subtle)]'
        : 'border border-[var(--border-hairline)] bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-overlay)] hover:text-[var(--text-primary)]';

  if (href) {
    return (
      <a
        href={href}
        id={id}
        title={title}
        aria-label={ariaLabel}
        className={`${base} ${variantClass} no-underline`}
      >
        {children}
      </a>
    );
  }
  return (
    <button
      type={type}
      id={id}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`${base} ${variantClass}`}
    >
      {children}
    </button>
  );
}

/**
 * A designed empty state. The pixel illustration is code-native and derived
 * from the label, so no two empty states look identical but none look random.
 */
export function EmptyState({
  label,
  body,
  action,
}: {
  label: string;
  body: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <EmptyGlyph label={label} />
      <div className="text-[13.5px] font-medium text-[var(--text-secondary)]">{label}</div>
      <p className="max-w-[46ch] text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">{body}</p>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

/**
 * The empty-state illustration.
 *
 * A small pixel scene: a stepped skyline with a single signal pixel that
 * reads as a distant beacon. The pattern is derived from the label so each
 * empty state differs, but the shape stays a designed symbol rather than
 * noise.
 */
function EmptyGlyph({ label }: { label: string }): ReactNode {
  const cell = 3;
  const grid = 14;
  const seed = label.length + label.charCodeAt(0);
  const blocks: ReactNode[] = [];

  // A stepped skyline: taller columns toward the middle, sparse at the edges.
  for (let column = 0; column < grid; column += 1) {
    const distance = Math.abs(column - (grid - 1) / 2);
    const height = Math.max(0, 5 - Math.round(distance / 1.3) + ((seed + column) % 2));
    for (let row = 0; row < height; row += 1) {
      const isTop = row === height - 1;
      blocks.push(
        <rect
          key={`${column}-${row}`}
          x={column * cell}
          y={(grid - 1 - row) * cell}
          width={cell}
          height={cell}
          fill={isTop ? 'var(--accent)' : 'var(--border-strong)'}
        />,
      );
    }
  }

  // One signal pixel above the skyline: the beacon that found nothing.
  const beaconColumn = 3 + (seed % (grid - 6));
  blocks.push(
    <rect
      key="beacon"
      x={beaconColumn * cell}
      y={(grid - 8) * cell}
      width={cell}
      height={cell}
      fill="var(--data)"
    />,
  );

  return (
    <svg
      width={grid * cell}
      height={grid * cell}
      viewBox={`0 0 ${grid * cell} ${grid * cell}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block' }}
    >
      {blocks}
    </svg>
  );
}

/** A loading placeholder. A skeleton, not a spinner: it preserves layout. */
export function LoadingBlock({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }): ReactNode {
  return (
    <div className="space-y-2 p-4" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="h-[11px] rounded-[2px] bg-[var(--surface-sunken)]"
          style={{
            width: `${100 - index * 14}%`,
            opacity: 1 - index * 0.18,
            animation: 'inifore-skeleton 1.4s ease-in-out infinite',
          }}
        />
      ))}
    </div>
  );
}

/** An inline notice. Tones map to the semantic status colours. */
export function Notice({
  tone = 'neutral',
  children,
  role,
}: {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  children: ReactNode;
  role?: string;
}): ReactNode {
  const color =
    tone === 'danger'
      ? 'var(--danger)'
      : tone === 'warning'
        ? 'var(--warning)'
        : tone === 'success'
          ? 'var(--success)'
          : tone === 'info'
            ? 'var(--data)'
            : 'var(--text-tertiary)';
  const background =
    tone === 'danger'
      ? 'var(--danger-subtle)'
      : tone === 'warning'
        ? 'var(--warning-subtle)'
        : tone === 'success'
          ? 'var(--success-subtle)'
          : tone === 'info'
            ? 'var(--data-subtle)'
            : 'var(--surface-sunken)';
  return (
    <div
      className="rounded-[var(--radius-md)] border-l-2 px-3 py-2.5 text-[12.5px] leading-[1.55]"
      style={{
        borderColor: color,
        background,
        color: 'var(--text-secondary)',
      }}
      role={role}
    >
      {children}
    </div>
  );
}

/** A definition row. Used for key/value technical detail. */
export function KeyValue({ items }: { items: ReadonlyArray<readonly [string, ReactNode]> }): ReactNode {
  return (
    <dl className="grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[12.5px] sm:grid-cols-[132px_minmax(0,1fr)]">
      {items.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-[var(--text-tertiary)]">{key}</dt>
          <dd className="min-w-0 break-words text-[var(--text-primary)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
