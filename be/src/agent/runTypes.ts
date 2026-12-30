import type { RemediationReport } from './loop.ts';

export type RunStatus =
  | 'created'
  | 'running'
  | 'waiting_tool'
  | 'verifying'
  | 'proven'
  | 'blocked'
  | 'failed'
  | 'no_impact'
  | 'cancelled';

export type RunStage =
  | 'prepare'
  | 'agent'
  | 'tests'
  | 'gates'
  | 'finalize'
  | 'done';

export interface RunEvent {
  runId: string;
  ts: string;
  type:
    | 'run.started'
    | 'run.stage_changed'
    | 'agent.started'
    | 'agent.completed'
    | 'verification.started'
    | 'verification.completed'
    | 'artifact.created'
    | 'tool.started'
    | 'tool.completed'
    | 'tool.failed'
    | 'run.completed'
    | 'run.blocked'
    | 'run.failed'
    | 'run.cancelled';
  stage: RunStage;
  round?: number;
  status?: RunStatus;
  detail?: Record<string, unknown>;
}

export interface RunRecord {
  version: 1;
  runId: string;
  status: RunStatus;
  stage: RunStage;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  repo: string;
  base: string | null;
  agent: string | null;
  test: string;
  maxRounds: number;
  round: number;
  cancelRequested: boolean;
  stopReason: string | null;
  reason: string | null;
  packetPath: string | null;
  reportPath: string | null;
  eventsPath: string | null;
  report: RemediationReport | null;
}

export interface RunPolicy {
  maxRounds: number;
  /** Stop if the same patch fingerprint fails verification twice in a row. */
  stopOnRepeatedPatch: boolean;
}

export const DEFAULT_RUN_POLICY: RunPolicy = {
  maxRounds: 3,
  stopOnRepeatedPatch: true,
};

const TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  created: ['running', 'cancelled', 'failed', 'no_impact'],
  running: ['waiting_tool', 'verifying', 'blocked', 'failed', 'no_impact', 'cancelled', 'proven'],
  waiting_tool: ['running', 'verifying', 'blocked', 'failed', 'cancelled'],
  verifying: ['running', 'proven', 'blocked', 'failed', 'cancelled'],
  proven: [],
  blocked: [],
  failed: [],
  no_impact: [],
  cancelled: [],
};

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`invalid run transition: ${from} -> ${to}`);
  }
}

export function isTerminal(status: RunStatus): boolean {
  return TRANSITIONS[status].length === 0;
}
