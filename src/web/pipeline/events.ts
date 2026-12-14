import type { Database } from '../db.ts';
import { newId, nowIso } from '../db.ts';

export interface RemediationEventInput {
  remediationId: string;
  runId: string;
  seq: number;
  eventType: string;
  actor: 'driftlock' | 'agent' | 'proof' | 'github' | 'system';
  status?: string | null;
  command?: string | null;
  exitCode?: number | null;
  durationMs?: number | null;
  filePaths?: string[];
  metadata?: Record<string, unknown>;
}

function redact(text: string): string {
  return text
    .replace(/(gh[pousr]_[A-Za-z0-9_]+)/g, '[redacted-token]')
    .replace(/(AIza[0-9A-Za-z\-_]+)/g, '[redacted-key]')
    .replace(/(Bearer\s+)[^\s"']+/gi, '$1[redacted]');
}

function clip(text: string, max = 1200): string {
  const t = redact(text);
  return t.length > max ? t.slice(0, max) + '…' : t;
}

export function appendRemediationEvent(db: Database, input: RemediationEventInput): void {
  db.prepare(`
    INSERT INTO remediation_events (id, remediation_id, run_id, seq, event_type, actor, status, command, exit_code, duration_ms, file_paths, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId('evt'),
    input.remediationId,
    input.runId,
    input.seq,
    input.eventType,
    input.actor,
    input.status ?? null,
    input.command ? clip(input.command, 500) : null,
    input.exitCode ?? null,
    input.durationMs ?? null,
    JSON.stringify((input.filePaths ?? []).slice(0, 50)),
    JSON.stringify(input.metadata ? JSON.parse(clip(JSON.stringify(input.metadata), 4000)) : {}),
    nowIso(),
  );
}

export function listRemediationEvents(db: Database, remediationId: string): Array<Record<string, unknown>> {
  const rows = db.prepare(`SELECT * FROM remediation_events WHERE remediation_id = ? ORDER BY seq ASC, created_at ASC`).all(remediationId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({ ...r }));
}
