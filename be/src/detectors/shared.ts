import type { Confidence, Direction, Finding, Pattern, SourceFile } from '../types.ts';

const MAX_SNIPPET = 160;
const SECRET_ASSIGN = /((?:api[_-]?key|secret|token|password|credential|auth|access[_-]?key|private[_-]?key)[^'"`:=\s]*\s*[:=]\s*)(['"`]?)([^\s'"`,}#]+)/ig;
const BEARER = /(Bearer\s+)[A-Za-z0-9._\-]+/g;
const KNOWN_TOKEN = /\b(sk_(?:live|test)_[A-Za-z0-9]+|ghp_[A-Za-z0-9]+|xox[baprs]-[A-Za-z0-9-]+|AIza[A-Za-z0-9_\-]+)\b/g;

export function redactSensitive(text: string): string {
  return text
    .replace(SECRET_ASSIGN, (_m, p1: string, q: string, v: string) => `${p1}${q}${/^\[REDACTED\]$/.test(v) ? v : '[REDACTED]'}`)
    .replace(BEARER, '$1[REDACTED]')
    .replace(KNOWN_TOKEN, '[REDACTED]');
}

export interface Target {
  target?: string | null;
  detail: string;
  provider?: string | null;
  confidence?: Confidence;
  direction?: Direction;
}

function defaultDirection(pattern: Pattern): Direction {
  if (pattern === 'route' || pattern === 'webhook') return 'inbound';
  if (pattern === 'direct-http' || pattern === 'sdk' || pattern === 'graphql' || pattern === 'rpc' || pattern === 'streaming' || pattern === 'generated-client' || pattern === 'spec-file') return 'outbound';
  return 'unknown';
}

/** Builds one finding, trimming the source line to keep reports small. */
export function makeFinding(
  pattern: Pattern,
  file: Pick<SourceFile, 'path'>,
  line: number,
  raw: string,
  info: Target,
): Finding {
  const trimmed = redactSensitive(raw.trim());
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
    confidence: info.confidence ?? 'definite',
    direction: info.direction ?? defaultDirection(pattern),
  };
}

/** Skips prose files for code-shaped rules, they only add noise. */
export function isCode(file: SourceFile): boolean {
  return !file.path.endsWith('.md');
}
