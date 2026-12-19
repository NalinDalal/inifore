import type { Finding, Pattern, SourceFile } from '../types.ts';

const MAX_SNIPPET = 160;

export interface Target {
  target?: string | null;
  detail: string;
  provider?: string | null;
}

/** Builds one finding, trimming the source line to keep reports small. */
export function makeFinding(
  pattern: Pattern,
  file: Pick<SourceFile, 'path'>,
  line: number,
  raw: string,
  info: Target,
): Finding {
  const trimmed = raw.trim();
  return {
    pattern,
    file: file.path,
    line,
    snippet: trimmed.length > MAX_SNIPPET
      ? `${trimmed.slice(0, MAX_SNIPPET - 1)}…`
      : trimmed,
    provider: info.provider ?? null,
    target: info.target ?? null,
    detail: info.detail,
  };
}

/** Skips prose files for code-shaped rules, they only add noise. */
export function isCode(file: SourceFile): boolean {
  return !file.path.endsWith('.md');
}
