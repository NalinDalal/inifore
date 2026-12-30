import { useState, type ReactNode } from 'react';

/**
 * Official product layer.
 *
 * Everything in this file renders technical evidence: change records, diffs,
 * verification surfaces. It therefore uses the product palette (Midnight
 * Navy, Signal Blue, Drift Teal, Alert Amber, Ice Cyan) rather than the
 * Color Field marketing colors.
 *
 * Rules enforced here:
 *   - Amber appears only on a real drift warning.
 *   - Teal appears only on an operation that actually succeeded.
 *   - No result is stated that the product did not produce.
 */

const PRODUCT = 'font-[family-name:var(--font-product)]';
const PRODUCT_MONO = 'font-[family-name:var(--font-mono)]';

export type StatusTone = 'pass' | 'warn' | 'info' | 'idle' | 'fail';

const STATUS_STYLE: Record<StatusTone, string> = {
  pass: 'border-drift-teal/50 bg-drift-teal/10 text-drift-teal',
  warn: 'border-alert-amber/60 bg-alert-amber/12 text-alert-amber',
  info: 'border-signal-blue/50 bg-signal-blue/12 text-ice-cyan',
  idle: 'border-cloud/25 bg-cloud/10 text-steel',
  fail: 'border-[#f26d6d]/50 bg-[#f26d6d]/12 text-[#ff9d9d]',
};

/** Status indicator. Amber is reserved for drift, never decoration. */
export function StatusTag({ tone, children }: { tone: StatusTone; children: ReactNode }): ReactNode {
  return (
    <span
      className={`${PRODUCT_MONO} inline-flex items-center gap-1.5 border px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.1em] ${STATUS_STYLE[tone]}`}
    >
      {tone === 'pass' ? <span className="inline-block h-1.5 w-1.5 animate-pulse-signal bg-drift-teal" aria-hidden="true"></span> : null}
      {children}
    </span>
  );
}

/** A mono metadata line for artifact headers. */
export function ArtifactMeta({ children }: { children: ReactNode }): ReactNode {
  return <span className={`${PRODUCT_MONO} text-[11px] uppercase tracking-[0.12em] text-steel`}>{children}</span>;
}

/**
 * The shell every technical artifact sits in: midnight surface, hairline
 * border, product typeface. Keeps evidence reading as engineering output.
 */
export function ProductPanel({
  label,
  meta,
  children,
  className = '',
  tilt = 'none',
}: {
  label: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  tilt?: 'none' | 'left' | 'right';
}): ReactNode {
  const tiltClass =
    tilt === 'left' ? 'lg:-rotate-1' : tilt === 'right' ? 'lg:rotate-1' : '';
  return (
    <div
      className={`${PRODUCT} border border-cloud/15 bg-midnight text-cloud shadow-[0_24px_60px_-24px_rgba(8,17,32,.85)] ${tiltClass} ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cloud/12 px-4 py-3">
        <ArtifactMeta>{label}</ArtifactMeta>
        {meta ? <div className="flex items-center gap-2">{meta}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** A mono key/value row inside a product artifact. */
export function ProductRow({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'accent' | 'warn';
}): ReactNode {
  const valueClass =
    tone === 'accent' ? 'text-ice-cyan' : tone === 'warn' ? 'text-alert-amber' : 'text-cloud';
  return (
    <div className="grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 border-b border-cloud/10 px-4 py-2.5 last:border-b-0 sm:grid-cols-[132px_minmax(0,1fr)]">
      <dt className={`${PRODUCT_MONO} text-[11px] uppercase tracking-[0.1em] text-steel`}>{label}</dt>
      <dd className={`${PRODUCT_MONO} min-w-0 break-words text-[13px] ${valueClass}`}>{value}</dd>
    </div>
  );
}

/**
 * Before/after source comparison. Removed lines read as a diff removal, added
 * lines as a diff addition, using the product palette rather than git red.
 */
export function DiffPanel({
  file,
  before,
  after,
}: {
  file: string;
  before: readonly string[];
  after: readonly string[];
}): ReactNode {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-px bg-cloud/10 sm:grid-cols-2">
      <div className="min-w-0 bg-midnight">
        <div className={`${PRODUCT_MONO} flex items-center justify-between border-b border-cloud/12 px-4 py-2 text-[11px] uppercase tracking-[0.1em] text-steel`}>
          <span>before</span>
          <span className="text-[#ff9d9d]">removed</span>
        </div>
        <pre className={`${PRODUCT_MONO} overflow-x-auto px-4 py-3 text-[12px] leading-6 text-cloud/70`}>
          {before.map((line, index) => (
            <div key={index} className="flex gap-3">
              <span className="w-5 shrink-0 select-none text-right text-cloud/25">{index + 1}</span>
              <span className="min-w-0">{line}</span>
            </div>
          ))}
        </pre>
      </div>
      <div className="min-w-0 bg-midnight">
        <div className={`${PRODUCT_MONO} flex items-center justify-between border-b border-cloud/12 px-4 py-2 text-[11px] uppercase tracking-[0.1em] text-steel`}>
          <span>after</span>
          <span className="text-drift-teal">added</span>
        </div>
        <pre className={`${PRODUCT_MONO} overflow-x-auto px-4 py-3 text-[12px] leading-6 text-cloud/80`}>
          {after.map((line, index) => (
            <div key={index} className="flex gap-3">
              <span className="w-5 shrink-0 select-none text-right text-cloud/25">{index + 1}</span>
              <span className="min-w-0">{line}</span>
            </div>
          ))}
        </pre>
      </div>
      <div className={`${PRODUCT_MONO} col-span-full flex flex-wrap items-center justify-between gap-2 bg-[#0c1626] px-4 py-2 text-[11px] uppercase tracking-[0.1em] text-steel`}>
        <span>{file}</span>
        <span className="text-cloud/60">1 file changed</span>
      </div>
    </div>
  );
}

/**
 * Verification gate list. Each row is a gate the engine actually ran; the
 * tone reflects the recorded result.
 */
export function GateList({
  gates,
}: {
  gates: ReadonlyArray<{ gate: string; result: string; detail: string; tone: StatusTone }>;
}): ReactNode {
  return (
    <ul className="divide-y divide-cloud/10">
      {gates.map((gate) => (
        <li key={gate.gate} className="grid gap-1 px-4 py-3 sm:grid-cols-[128px_92px_minmax(0,1fr)] sm:items-baseline sm:gap-4">
          <span className={`${PRODUCT_MONO} text-[12px] font-medium text-cloud/90`}>{gate.gate}</span>
          <span>
            <StatusTag tone={gate.tone}>{gate.result}</StatusTag>
          </span>
          <span className="text-[13px] leading-6 text-steel">{gate.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A horizontal pipeline of provider-driven stages. Each stage is a real
 * product step, labeled in mono.
 */
export function PipelineStrip({
  stages,
}: {
  stages: ReadonlyArray<{ label: string; value: string; tone?: StatusTone; state?: string }>;
}): ReactNode {
  const [active, setActive] = useState(0);
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
      {stages.map((stage, index) => {
        const isActive = index === active;
        return (
          <button
            key={stage.label}
            type="button"
            className={`${PRODUCT} group flex flex-1 flex-col items-start gap-1 border px-4 py-3 text-left transition-colors ${
              isActive ? 'border-signal-blue/60 bg-signal-blue/10' : 'border-cloud/15 bg-midnight hover:border-cloud/30'
            }`}
            aria-pressed={isActive}
            onClick={() => setActive(index)}
          >
            <span className={`${PRODUCT_MONO} text-[10px] uppercase tracking-[0.14em] ${isActive ? 'text-ice-cyan' : 'text-steel'}`}>
              {stage.label}
            </span>
            <span className="font-mono text-[13px] text-cloud/90">{stage.value}</span>
            {stage.state ? (
              <span className={`${PRODUCT_MONO} text-[10px] uppercase tracking-[0.1em] ${stage.tone === 'pass' ? 'text-drift-teal' : 'text-steel'}`}>
                {stage.state}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A drifting-warning surface. Amber is used here because this genuinely
 * represents provider drift, not decoration.
 */
export function DriftNotice({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className={`${PRODUCT} flex items-start gap-3 border border-alert-amber/40 bg-alert-amber/8 px-4 py-3`}>
      <span className="mt-1 inline-block h-2 w-2 shrink-0 bg-alert-amber" aria-hidden="true"></span>
      <div className="min-w-0 text-[13px] leading-6 text-cloud/85">{children}</div>
    </div>
  );
}
