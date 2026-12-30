import { useEffect, useState, type ReactNode } from 'react';
import { clearFlash, useAppState } from '../state/store.ts';

/**
 * Toast host.
 *
 * Toasts confirm completed work quietly. They enter with a short rise and
 * leave faster than they arrived. Under reduced motion they appear and
 * disappear instantly.
 */
export function ToastHost(): ReactNode {
  const { flash } = useAppState();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!flash) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
      clearFlash(flash.id);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  if (!flash) return null;

  const colour =
    flash.tone === 'danger'
      ? 'var(--danger)'
      : flash.tone === 'info'
        ? 'var(--data)'
        : 'var(--success)';

  return (
    <div
      className="pointer-events-none fixed bottom-5 right-5 z-50 max-w-[420px] max-[640px]:inset-x-4 max-[640px]:max-w-none"
      role="status"
      aria-live="polite"
    >
      <div
        className="pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-overlay)] px-3.5 py-2.5 text-[12.5px] leading-[1.55] text-[var(--text-primary)] shadow-[var(--shadow-2)]"
        style={{
          borderLeftColor: colour,
          borderLeftWidth: '3px',
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0)' : 'translateY(6px)',
          transition:
            'opacity var(--motion-in) var(--ease-out), transform var(--motion-in) var(--ease-out)',
        }}
      >
        <span
          aria-hidden="true"
          className="mt-[5px] inline-block h-[7px] w-[7px] shrink-0"
          style={{ background: colour }}
        />
        <span className="min-w-0">{flash.message}</span>
      </div>
    </div>
  );
}
