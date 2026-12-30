export type OpsLogLevel = 'info' | 'warn' | 'error';

export type OpsLogFields = Record<string, unknown>;

export interface OpsLogEntry {
  ts: string;
  level: OpsLogLevel;
  component: string;
  event: string;
  message: string;
  [key: string]: unknown;
}

export type OpsLogSink = (entry: OpsLogEntry) => void;

export interface OpsLogger {
  readonly component: string;
  info(event: string, message: string, fields?: OpsLogFields): void;
  warn(event: string, message: string, fields?: OpsLogFields): void;
  error(event: string, message: string, fields?: OpsLogFields): void;
}

export type OpsErrorCategory =
  | 'connection'
  | 'connect_timeout'
  | 'pool_exhausted'
  | 'pool_closed'
  | 'query_timeout'
  | 'statement_timeout'
  | 'idle_transaction_timeout'
  | 'auth'
  | 'database_missing'
  | 'timeout'
  | 'migration_lock_timeout'
  | 'deadlock'
  | 'serialization'
  | 'database_error'
  | 'unknown';

const MAX_MESSAGE_LENGTH = 500;
const MAX_FIELD_STRING_LENGTH = 300;
const RESERVED_ENTRY_KEYS = new Set(['ts', 'level', 'component', 'event', 'message']);

export function redactText(input: string): string {
  let text = input;
  // Database URLs are replaced completely: leaving a scheme fragment behind
  // still reads as a leaked connection string in logs.
  text = text.replace(/\bpostgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[redacted-database-url]');
  text = text.replace(/\b(https?|wss?):\/\/([^/\s:@]+):([^/\s@]+)@/gi, '$1://[redacted]@');
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  text = text.replace(
    /\b((?:password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    '$1[redacted]',
  );
  text = text.replace(/\b(?:dl_live_|gh[opsu]_|sk-)[A-Za-z0-9_-]{8,}\b/g, '[redacted]');
  text = text.replace(/[\r\n\t]+/g, ' ');
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}...` : text;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function errorFields(error: unknown): OpsLogFields {
  const fields: OpsLogFields = { errorCategory: classifyError(error) };
  if (error instanceof Error) {
    fields['errorName'] = redactText(error.name || 'Error');
    fields['errorMessage'] = redactText(error.message || error.name || 'Error');
  } else {
    fields['errorName'] = 'Error';
    fields['errorMessage'] = redactText(String(error));
  }
  const record = asRecord(error);
  if (record) {
    for (const key of ['code', 'errno', 'syscall']) {
      const value = record[key];
      if (typeof value === 'string' || typeof value === 'number') {
        fields[`error${key.charAt(0).toUpperCase()}${key.slice(1)}`] =
          typeof value === 'string' ? redactText(value) : value;
      }
    }
  }
  return fields;
}

function lowerMessage(error: unknown): string {
  if (error instanceof Error) return error.message.toLowerCase();
  return String(error).toLowerCase();
}

function errorCode(error: unknown): string | null {
  const record = asRecord(error);
  const code = record?.['code'];
  return typeof code === 'string' ? code : null;
}

export function classifyError(error: unknown): OpsErrorCategory {
  const message = lowerMessage(error);
  const code = errorCode(error);

  if (message.includes('timeout exceeded when trying to connect')) return 'pool_exhausted';
  if (
    message.includes('cannot use a pool after calling end')
    || message.includes('database pool is closed')
    || message.includes('pool is closed')
    || message.includes('pool has ended')
  ) return 'pool_closed';
  if (
    message.includes('connection terminated due to connection timeout')
    || message.includes('connection timeout')
  ) return 'connect_timeout';
  if (message.includes('migration lock timeout') || message.includes('migration advisory lock')) {
    return 'migration_lock_timeout';
  }
  if (
    message.includes('idle-in-transaction timeout')
    || message.includes('idle_in_transaction_session_timeout')
    || message.includes('idle transaction timeout')
  ) return 'idle_transaction_timeout';
  if (message.includes('statement timeout') || message.includes('statement_timeout')) {
    return 'statement_timeout';
  }
  if (message.includes('query read timeout') || message.includes('query timeout')) {
    return 'query_timeout';
  }
  if (message.includes('health check timed out')) return 'timeout';
  if (message.includes('deadlock detected')) return 'deadlock';
  if (message.includes('could not serialize access')) return 'serialization';
  if (message.includes('password authentication failed') || message.includes('authentication failed')) {
    return 'auth';
  }
  if (message.includes('does not exist') && message.includes('database')) return 'database_missing';
  if (
    message.includes('connection terminated')
    || message.includes('connection ended')
    || message.includes('client has encountered a connection error')
    || message.includes('client was closed and is not queryable')
    || message.includes('not queryable')
    || message.includes('terminating connection due to administrator command')
    || message.includes('server closed the connection')
  ) return 'connection';

  if (code) {
    if (code === '57014') return 'statement_timeout';
    if (code === '25P03') return 'idle_transaction_timeout';
    if (code === '28P01' || code === '28000') return 'auth';
    if (code === '3D000') return 'database_missing';
    if (code === '40P01') return 'deadlock';
    if (code === '40001') return 'serialization';
    if (code === '08000' || code === '08001' || code === '08003' || code === '08004' || code === '08006') {
      return 'connection';
    }
    if (code === '57P01' || code === '57P02' || code === '57P03') return 'connection';
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ENOTFOUND'
      || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EPIPE' || code === 'ECONNABORTED') {
      return 'connection';
    }
    if (code === 'ETIMEDOUT') return 'timeout';
    if (/^[0-9A-Z]{5}$/.test(code)) return 'database_error';
  }
  if (message.includes('timeout') || message.includes('timed out')) return 'timeout';
  if (message.includes('connect') && message.includes('refused')) return 'connection';
  return 'unknown';
}

const AVAILABILITY_CATEGORIES = new Set<OpsErrorCategory>([
  'connection',
  'connect_timeout',
  'pool_exhausted',
  'pool_closed',
  'query_timeout',
  'idle_transaction_timeout',
  'auth',
  'database_missing',
  'timeout',
]);

export function isDatabaseAvailabilityError(error: unknown): boolean {
  return AVAILABILITY_CATEGORIES.has(classifyError(error));
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return redactText(value).slice(0, MAX_FIELD_STRING_LENGTH);
  }
  if (value instanceof Error) return errorFields(value);
  if (typeof value !== 'object') return undefined;
  if (depth >= 3) return '[truncated]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1, seen));
  }
  const record = asRecord(value);
  if (!record) return String(value);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record).slice(0, 30)) {
    const sanitized = sanitizeValue(item, depth + 1, seen);
    if (sanitized !== undefined) out[key] = sanitized;
  }
  return out;
}

export function sanitizeFields(fields: OpsLogFields | undefined): OpsLogFields {
  if (!fields) return {};
  const sanitized = sanitizeValue(fields, 0, new WeakSet());
  return asRecord(sanitized) ?? {};
}

function defaultSink(entry: OpsLogEntry): void {
  const line = `${JSON.stringify(entry)}\n`;
  if (entry.level === 'info') process.stdout.write(line);
  else process.stderr.write(line);
}

export function createOpsLogger(options: { component: string; sink?: OpsLogSink }): OpsLogger {
  const component = options.component;
  const sink = options.sink ?? defaultSink;

  const write = (level: OpsLogLevel, event: string, message: string, fields?: OpsLogFields): void => {
    const entry: OpsLogEntry = {
      ts: new Date().toISOString(),
      level,
      component,
      event: redactText(event),
      message: redactText(String(message)),
    };
    const sanitized = sanitizeFields(fields);
    for (const [key, value] of Object.entries(sanitized)) {
      if (!RESERVED_ENTRY_KEYS.has(key)) entry[key] = value;
    }
    try {
      sink(entry);
    } catch {
      // Operational logging must never take the backend down.
    }
  };

  return {
    component,
    info(event, message, fields) { write('info', event, message, fields); },
    warn(event, message, fields) { write('warn', event, message, fields); },
    error(event, message, fields) { write('error', event, message, fields); },
  };
}

export const backendLog = createOpsLogger({ component: 'backend' });
export const postgresLog = createOpsLogger({ component: 'postgres' });
