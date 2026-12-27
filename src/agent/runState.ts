import { mkdir, readFile, rename, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { RunEvent, RunRecord, RunStatus, RunStage } from './runTypes.ts';
import { assertTransition, isTerminal } from './runTypes.ts';

export function newRunId(): string {
  const d = new Date().toISOString().replace(/[:.]/g, '-');
  return `run-${d}-${randomUUID().slice(0, 8)}`;
}

export function runDir(repo: string, runId: string): string {
  return join(repo, '.driftlock', 'runs', runId);
}

export function runJsonPath(repo: string, runId: string): string {
  return join(runDir(repo, runId), 'run.json');
}

export function eventsJsonlPath(repo: string, runId: string): string {
  return join(runDir(repo, runId), 'events.jsonl');
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
}

export async function ensureRunDir(repo: string, runId: string): Promise<string> {
  const dir = runDir(repo, runId);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function saveRun(repo: string, record: RunRecord): Promise<void> {
  await ensureRunDir(repo, record.runId);
  const next = { ...record, updatedAt: new Date().toISOString() };
  await atomicWrite(runJsonPath(repo, record.runId), `${JSON.stringify(next, null, 2)}\n`);
  // keep in-memory caller object consistent
  record.updatedAt = next.updatedAt;
}

export async function loadRun(repo: string, runId: string): Promise<RunRecord | null> {
  try {
    const raw = JSON.parse(await readFile(runJsonPath(repo, runId), 'utf8')) as RunRecord;
    if (!raw || raw.version !== 1 || raw.runId !== runId) return null;
    return raw;
  } catch {
    return null;
  }
}

export async function appendEvent(repo: string, event: RunEvent): Promise<void> {
  await ensureRunDir(repo, event.runId);
  await appendFile(eventsJsonlPath(repo, event.runId), `${JSON.stringify(event)}\n`, 'utf8');
}

export function makeEvent(runId: string, type: RunEvent['type'], stage: RunStage, opts: Partial<RunEvent> = {}): RunEvent {
  return { runId, ts: new Date().toISOString(), type, stage, ...opts };
}

export async function transitionRun(
  repo: string,
  record: RunRecord,
  to: RunStatus,
  stage: RunStage,
  opts: { reason?: string | null; round?: number; detail?: Record<string, unknown>; eventType?: RunEvent['type'] } = {},
): Promise<RunRecord> {
  assertTransition(record.status, to);
  record.status = to;
  record.stage = stage;
  if (opts.reason !== undefined) record.reason = opts.reason;
  if (opts.round !== undefined) record.round = opts.round;
  if (to === 'running' && !record.startedAt) record.startedAt = new Date().toISOString();
  if (isTerminal(to)) record.endedAt = new Date().toISOString();
  await saveRun(repo, record);
  const eventType = opts.eventType ?? (
    to === 'proven' ? 'run.completed' :
    to === 'blocked' ? 'run.blocked' :
    to === 'failed' ? 'run.failed' :
    to === 'cancelled' ? 'run.cancelled' :
    to === 'no_impact' ? 'run.blocked' :
    'run.stage_changed'
  );
  await appendEvent(repo, makeEvent(record.runId, eventType, stage, {
    status: to,
    round: opts.round ?? record.round,
    detail: { reason: record.reason, stopReason: record.stopReason, ...(opts.detail ?? {}) },
  }));
  return record;
}

export function createRunRecord(input: {
  runId: string;
  repo: string;
  base: string | null;
  agent: string | null;
  test: string;
  maxRounds: number;
}): RunRecord {
  const now = new Date().toISOString();
  return {
    version: 1,
    runId: input.runId,
    status: 'created',
    stage: 'prepare',
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    endedAt: null,
    repo: input.repo,
    base: input.base,
    agent: input.agent,
    test: input.test,
    maxRounds: input.maxRounds,
    round: 0,
    cancelRequested: false,
    stopReason: null,
    reason: null,
    packetPath: null,
    reportPath: null,
    eventsPath: null,
    report: null,
  };
}
