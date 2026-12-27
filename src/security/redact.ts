const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(sk_(?:live|test)_[A-Za-z0-9]{10,})\b/g,
  /\b(rk_(?:live|test)_[A-Za-z0-9]{16,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(AIza[0-9A-Za-z\-_]{20,})\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._\-+/=]{12,}/gi,
  /\b(api[_-]?key|token|secret|password|authorization)\b\s*[:=]\s*["']?([^\s"',`]{8,})/gi,
];

/** Redacts obvious secrets before writing prompts/logs/packets. Best-effort, not a security boundary. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match: string, ...args: unknown[]) => {
      // args are [...captureGroups, offset, string, maybeNamedGroups]
      const groups = args.slice(0, -2).filter((x): x is string => typeof x === 'string');
      const a = groups[0];
      const b = groups[1];
      if (a !== undefined && b !== undefined) return `${a}=[REDACTED]`;
      if (a !== undefined && /^Bearer\s+$/i.test(a)) return `${a}[REDACTED]`;
      return '[REDACTED]';
    });
  }
  return out;
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.map((v) => redactUnknown(v));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|secret|password|authorization|api.?key|cookie/i.test(k)) out[k] = '[REDACTED]';
      else out[k] = redactUnknown(v);
    }
    return out;
  }
  return value;
}
