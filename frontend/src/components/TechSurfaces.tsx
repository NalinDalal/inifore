import { type ReactNode } from 'react';
import { PixelMark } from './PixelMark.tsx';
import { StatusChip } from './StatusChip.tsx';

/**
 * Technical surfaces for the authenticated application.
 *
 * These render recorded evidence. Nothing here computes a verdict or invents
 * a result. Diffs show what the agent produced, gates show what the engine
 * recorded.
 */

/**
 * A unified diff with line numbers and add/remove markers.
 *
 * Colour is never the only signal: added lines carry a `+` marker and removed
 * lines a `-`, both readable without colour.
 */
export function DiffViewer({
  diff,
  file,
  emptyLabel = 'No diff was captured.',
}: {
  diff: string;
  file?: string;
  emptyLabel?: string;
}): ReactNode {
  if (!diff || !diff.trim()) {
    return <p className="px-4 py-3 text-[12.5px] text-[var(--text-tertiary)]">{emptyLabel}</p>;
  }

  const lines = diff.split('\n').slice(0, 1200);
  let oldLine = 0;
  let newLine = 0;

  const rows: ReactNode[] = [];
  for (const [index, line] of lines.entries()) {
    let kind: 'meta' | 'add' | 'del' | 'context' = 'context';
    let oldNo: number | null = null;
    let newNo: number | null = null;

    if (
      line.startsWith('+++') ||
      line.startsWith('---') ||
      line.startsWith('@@') ||
      line.startsWith('diff ') ||
      line.startsWith('index ')
    ) {
      kind = 'meta';
    } else if (line.startsWith('+')) {
      kind = 'add';
      newLine += 1;
      newNo = newLine;
    } else if (line.startsWith('-')) {
      kind = 'del';
      oldLine += 1;
      oldNo = oldLine;
    } else {
      oldLine += 1;
      newLine += 1;
      oldNo = oldLine;
      newNo = newLine;
    }

    const marker = kind === 'add' ? '+' : kind === 'del' ? '-' : ' ';

    rows.push(
      <div
        key={index}
        className="grid grid-cols-[38px_38px_16px_minmax(0,1fr)] font-mono text-[12px] leading-[1.6]"
        style={{
          background:
            kind === 'add'
              ? 'var(--success-subtle)'
              : kind === 'del'
                ? 'var(--danger-subtle)'
                : kind === 'meta'
                  ? 'var(--surface-sunken)'
                  : 'transparent',
        }}
      >
        <span className="select-none border-r border-[var(--border-hairline)] px-1.5 text-right tabular-nums text-[var(--text-tertiary)]">
          {oldNo ?? ''}
        </span>
        <span className="select-none border-r border-[var(--border-hairline)] px-1.5 text-right tabular-nums text-[var(--text-tertiary)]">
          {newNo ?? ''}
        </span>
        <span
          className="select-none text-center"
          style={{
            color:
              kind === 'add' ? 'var(--success)' : kind === 'del' ? 'var(--danger)' : 'var(--text-tertiary)',
          }}
        >
          {marker}
        </span>
        <span className="whitespace-pre-wrap break-words px-2 text-[var(--text-secondary)]">
          {kind === 'meta' ? line : line.replace(/^[+-]/, '')}
        </span>
      </div>,
    );
  }

  return (
    <div className="overflow-hidden">
      {file ? (
        <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-sunken)] px-3 py-1.5">
          <span className="font-mono text-[11.5px] text-[var(--text-secondary)]">{file}</span>
          <span className="ml-auto text-[11px] text-[var(--text-tertiary)]">{lines.length} lines</span>
        </div>
      ) : null}
      <div className="overflow-x-auto bg-[var(--surface-inset)]">{rows}</div>
    </div>
  );
}

/**
 * The impact list: which files read the changed field.
 *
 * Each row shows the location, the field, the match confidence, and the actual
 * source line, so a reader can judge the match themselves.
 */
export function ImpactList({
  impacts,
}: {
  impacts: ReadonlyArray<{
    file: string;
    line: number;
    field: string;
    confidence: string;
    snippet: string;
  }>;
}): ReactNode {
  if (impacts.length === 0) {
    return (
      <p className="px-4 py-3 text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
        No call site in this repository reads the changed field. Inifore matched provider usage against the changed
        paths and found nothing.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-[var(--border-hairline)]">
      {impacts.map((impact, index) => (
        <li
          key={`${impact.file}-${impact.line}-${index}`}
          className="grid gap-1.5 px-4 py-2.5 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(160px,auto)_minmax(120px,auto)_auto_minmax(0,1fr)] sm:items-baseline sm:gap-4"
        >
          <span className="font-mono text-[12px] text-[var(--data)]">
            {impact.file}:{impact.line}
          </span>
          <span className="truncate font-mono text-[12px] text-[var(--text-secondary)]" title={impact.field}>
            {impact.field}
          </span>
          <StatusChip
            label={impact.confidence}
            tone={impact.confidence === 'exact' ? 'success' : 'warning'}
            detail={impact.confidence === 'exact' ? 'Exact path match' : 'Field suffix match'}
          />
          <span className="min-w-0 truncate font-mono text-[11.5px] text-[var(--text-tertiary)]" title={impact.snippet}>
            {impact.snippet}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The proof gates.
 *
 * Each gate shows its name, whether it passed, and the detail the engine
 * recorded. The pass/fail glyph is a shape as well as a colour.
 */
export function GateList({
  gates,
  integrityPreserved,
}: {
  gates: ReadonlyArray<{ name: string; passed: boolean; detail: string }>;
  integrityPreserved?: boolean;
}): ReactNode {
  return (
    <ul className="divide-y divide-[var(--border-hairline)]">
      {gates.map((gate) => (
        <li
          key={gate.name}
          className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_88px_minmax(0,1fr)] sm:items-baseline sm:gap-4"
        >
          <span className="font-mono text-[12px] text-[var(--text-primary)]">{gate.name}</span>
          <span>
            <StatusChip
              label={gate.passed ? 'PASS' : 'FAIL'}
              tone={gate.passed ? 'success' : 'danger'}
            />
          </span>
          <span className="text-[12px] leading-[1.55] text-[var(--text-secondary)]">{gate.detail}</span>
        </li>
      ))}
      {integrityPreserved !== undefined ? (
        <li className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_88px_minmax(0,1fr)] sm:items-baseline sm:gap-4">
          <span className="font-mono text-[12px] text-[var(--text-primary)]">test integrity</span>
          <span>
            <StatusChip
              label={integrityPreserved ? 'PRESERVED' : 'NOT PROVEN'}
              tone={integrityPreserved ? 'success' : 'danger'}
            />
          </span>
          <span className="text-[12px] leading-[1.55] text-[var(--text-secondary)]">
            {integrityPreserved
              ? 'The detecting test was not deleted or weakened.'
              : 'The fix cannot be shown to have left the detecting test intact.'}
          </span>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * A provider identity: pixel mark, provider name, and what kind of source it
 * is. The source kind changes how strong the impact evidence is, so it is
 * stated rather than left for the reader to guess.
 */
export function ProviderIdentity({
  provider,
  sourceKind,
  size = 16,
}: {
  provider: string;
  sourceKind?: string;
  size?: 16 | 20;
}): ReactNode {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <PixelMark name={provider} size={size} color="var(--data)" title={`${provider} provider mark`} />
      <span className="min-w-0 truncate text-[12.5px] text-[var(--text-primary)]">{provider}</span>
      {sourceKind ? (
        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
          {sourceKind}
        </span>
      ) : null}
    </span>
  );
}
