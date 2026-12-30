import type { Database } from '../db.ts';
import { newId, nowIso } from '../db.ts';

export interface RemediationEventInput {
  remediationId: string;
  runId: string;
  seq: number;
  eventType: string;
  actor: 'inifore' | 'agent' | 'proof' | 'github' | 'system';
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

export async function appendRemediationEvent(db: Database, input: RemediationEventInput): Promise<void> {
  await db.run(
    `INSERT INTO remediation_events (id, remediation_id, run_id, seq, event_type, actor, status, command, exit_code, duration_ms, file_paths, metadata, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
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
    ],
  );
}

export async function listRemediationEvents(db: Database, remediationId: string): Promise<Array<Record<string, unknown>>> {
  const rows = await db.all(
    'SELECT * FROM remediation_events WHERE remediation_id = $1 ORDER BY seq ASC, created_at ASC',
    [remediationId],
  );
  return rows.map((r) => ({ ...r }));
}
