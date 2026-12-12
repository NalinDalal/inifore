import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database, DriftRow, InvestigationRow, RemediationRow, RepoRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { newId, nowIso } from '../db.ts';
import { runFix } from '../../agent/fixRun.ts';
import type { FixArgs } from '../../agent/fixRun.ts';
import { serializeBaseline } from '../../observer/baseline.ts';
import type { Baseline } from '../../observer/types.ts';
import { capturePatch, gitHead, resetWorkspaceForRemediation } from '../workspaces.ts';
import { evidenceBody, parseChangeEvent, parseImpacts } from './shared.ts';
import { syncArtifactsDir } from './sync.ts';

export interface RemediateDeps {
  db: Database;
  config: WebConfig;
  /** Per-account override; falls back to the server environment. */
  agentCmd?: string | null;
}

export interface RemediateResult {
  remediationId: string;
  status: RemediationRow['status'];
  proven: boolean;
  changedFiles: string[];
  gates: number;
}

/**
 * Builds a baseline containing the pre-change evidence for this event, so the
 * existing remediation harness re-derives the same impact instead of trusting
 * a stored claim.
 */
function baselineForEvent(
  event: NonNullable<ReturnType<typeof parseChangeEvent>>,
  body: string,
): Baseline {
  return {
    version: 1,
    updatedAt: nowIso(),
    sources: {
      [event.sourceId]: {
        url: event.before?.url ?? event.after.url,
        kind: event.sourceKind,
        etag: null,
        hash: event.before?.hash ?? '',
        body,
        fetchedAt: event.before?.fetchedAt ?? nowIso(),
      },
    },
  };
}

function getInvestigation(db: Database, driftId: string): InvestigationRow | null {
  const row = db.prepare('SELECT * FROM investigations WHERE drift_id = ?').get(driftId);
  if (!row) return null;
  return {
    id: String(row.id),
    drift_id: String(row.drift_id),
    repo_id: String(row.repo_id),
    user_id: String(row.user_id),
    status: row.status === 'running' || row.status === 'succeeded' || row.status === 'needs_review' || row.status === 'failed' ? row.status : 'queued',
    classification: row.classification === 'not_affected' || row.classification === 'potentially_affected' || row.classification === 'affected' ? row.classification : null,
    confidence: row.confidence === 'high' || row.confidence === 'medium' || row.confidence === 'low' ? row.confidence : null,
    summary: row.summary === null ? null : String(row.summary),
    impacted_files: String(row.impacted_files),
    decision: row.decision === null ? null : String(row.decision),
    packet_path: row.packet_path === null ? null : String(row.packet_path),
    log_path: row.log_path === null ? null : String(row.log_path),
    run_meta: row.run_meta === null ? null : String(row.run_meta),
    verified_locations: String(row.verified_locations),
    error: row.error === null ? null : String(row.error),
    started_at: row.started_at === null ? null : String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    created_at: String(row.created_at),
  };
}

export async function remediateDrift(
  deps: RemediateDeps,
  drift: DriftRow,
  repo: RepoRow,
  report: (progress: number, message: string) => void,
): Promise<RemediateResult> {
  const { db, config } = deps;
  const agentCmd = deps.agentCmd ?? config.agentCmd;
  const event = parseChangeEvent(drift.payload);
  if (!event) throw new Error('stored drift event is malformed');
  const investigation = getInvestigation(db, drift.id);
  if (!investigation) throw new Error('investigation has not run');
  if (investigation.classification !== 'affected') {
    throw new Error(`refusing remediation: classification is ${investigation.classification ?? 'unknown'}`);
  }
  if (!agentCmd) throw new Error('no remediation agent configured (DRIFTLOCK_AGENT_CMD)');
  const before = event.before;
  if (!before) throw new Error('event has no before snapshot; compliance baseline is unavailable');
  const body = evidenceBody(db, repo.id, event.sourceId, before.hash);
  if (!body) throw new Error('the pre-change evidence body is missing; cannot establish a baseline for proof');
  const impacts = parseImpacts(drift.impacts);
  if (impacts.length === 0) throw new Error('no impacted call sites were matched; refusing to ask an agent for a speculative fix');

  const existing = db.prepare('SELECT * FROM remediations WHERE drift_id = ?').get(drift.id);
  const remediationId = existing ? String(existing.id) : newId('rem');
  if (existing) {
    db.prepare(`
      UPDATE remediations SET status = 'running', error = NULL, started_at = ?, finished_at = NULL,
        report = NULL, diff = NULL, changed_files = '[]'
      WHERE id = ?
    `).run(nowIso(), remediationId);
  } else {
    db.prepare(`
      INSERT INTO remediations (id, drift_id, investigation_id, repo_id, user_id, status, changed_files, created_at, started_at)
      VALUES (?, ?, ?, ?, ?, 'running', '[]', ?, ?)
    `).run(remediationId, drift.id, investigation.id, repo.id, repo.user_id, nowIso(), nowIso());
  }

  report(10, 'preparing a server-side workspace');
  const { workspace, dirty } = await resetWorkspaceForRemediation(db, config, repo);
  if (dirty.length > 0) {
    const preview = dirty.slice(0, 5).join('; ');
    throw new Error(`the workspace has uncommitted changes (${preview}); commit or stash them before remediation so the proof starts from a known revision`);
  }
  const base = await gitHead(workspace);
  const dir = join(config.dataDir, 'runs', repo.id, drift.id);
  const remediationDir = join(dir, 'remediation');
  await mkdir(remediationDir, { recursive: true });
  const baselinePath = join(remediationDir, 'baseline.json');
  await writeFile(baselinePath, serializeBaseline(baselineForEvent(event, body)), 'utf8');

  const args: FixArgs = {
    repo: workspace,
    watch: [{ id: event.sourceId, url: event.after.url, kind: event.sourceKind }],
    baselinePath,
    contractsPath: join(syncArtifactsDir(config, repo.id), 'contracts.json'),
    outDir: remediationDir,
    update: false,
    quiet: true,
    watchOnly: true,
    agent: agentCmd,
    base,
    test: config.testCmd,
    maxRounds: 2,
    allowDirty: true,
    prepareOnly: false,
  };

  report(25, 'agent is preparing the fix');
  const result = await runFix(args);
  if (!result.report) {
    throw new Error(`remediation did not produce a verifiable report (exit ${result.code})`);
  }
  report(85, 'capturing the proposed diff');
  const changed = result.report.changedFiles.filter((file) => !file.startsWith('.driftlock/'));
  const patch = await capturePatch(workspace, changed);
  const status: RemediationRow['status'] = result.report.proven ? 'proven' : 'not_proven';

  db.prepare(`
    UPDATE remediations SET status = ?, report = ?, diff = ?, changed_files = ?, finished_at = ?
    WHERE id = ?
  `).run(status, JSON.stringify(result.report), patch, JSON.stringify(changed), nowIso(), remediationId);

  return {
    remediationId,
    status,
    proven: result.report.proven,
    changedFiles: changed,
    gates: result.report.proof ? result.report.proof.gates.filter((gate) => gate.passed).length : 0,
  };
}
