import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The drift signal: the product's signature motion.
 *
 * It explains a recorded pipeline in one glance. A pixel pulse leaves the
 * provider mark, travels to the affected code, then to the proof gates. It
 * plays once, on demand, and never loops.
 *
 * It is a visual explanation of what the backend recorded. It does not
 * represent live status and never implies a result that was not proven.
 */

type Stage = 'provider' | 'impact' | 'gates';

interface StageSpec {
  id: Stage;
  label: string;
  detail: string;
}

/** Delay before each stage lights up, in milliseconds. */
const STAGE_TIMING: Record<Stage, number> = {
  provider: 0,
  impact: 320,
  gates: 640,
};

export function DriftSignal({
  stages,
  hasImpact,
  proven,
  onReplay,
}: {
  stages: ReadonlyArray<StageSpec>;
  hasImpact: boolean;
  proven: boolean;
  onReplay: () => void;
}): ReactNode {
  const [run, setRun] = useState(0);
  const [active, setActive] = useState<Stage | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setActive('gates');
      return;
    }
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
    setActive(null);

    for (const stage of stages) {
      const timer = window.setTimeout(() => setActive(stage.id), STAGE_TIMING[stage.id]);
      timers.current.push(timer);
    }
    return () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current = [];
    };
  }, [run, stages]);

  const replay = (): void => {
    setRun((value) => value + 1);
    onReplay();
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
      <div className="flex items-center gap-1.5">
        {stages.map((stage, index) => {
          const lit = active === stage.id;
          const reached = active !== null && STAGE_TIMING[active] >= STAGE_TIMING[stage.id];
          const colour =
            stage.id === 'gates'
              ? proven
                ? 'var(--success)'
                : 'var(--text-tertiary)'
              : stage.id === 'impact'
                ? hasImpact
                  ? 'var(--warning)'
                  : 'var(--text-tertiary)'
                : 'var(--accent)';

          return (
            <span key={stage.id} className="flex items-center gap-1.5">
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className="h-px w-4 transition-colors duration-200"
                  style={{
                    background: reached ? colour : 'var(--border-hairline)',
                  }}
                />
              ) : null}
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-[7px] w-[7px] transition-transform duration-200"
                  style={{
                    background: reached ? colour : 'var(--border-strong)',
                    transform: lit ? 'scale(1.5)' : 'scale(1)',
                    boxShadow: lit ? `0 0 0 3px color-mix(in srgb, ${colour} 22%, transparent)` : 'none',
                  }}
                />
                <span
                  className="font-mono text-[10.5px] uppercase tracking-[0.07em] transition-colors duration-200"
                  style={{ color: reached ? colour : 'var(--text-tertiary)' }}
                >
                  {stage.label}
                </span>
              </span>
            </span>
          );
        })}
      </div>
      <button
        type="button"
        className="ml-auto inline-flex h-6 items-center rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-transparent px-2 text-[11px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-overlay)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        onClick={replay}
      >
        Replay
      </button>
    </div>
  );
}
