import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database, DriftRow, InvestigationRow, RepoRow } from '../db.ts';
import type { WebConfig } from '../config.ts';
import { newId, nowIso } from '../db.ts';
import { runAgentCommand } from '../../agent/invoke.ts';
import {
  buildInvestigationPacket,
  normalizeDecision,
  parseDecision,
} from '../../agent/investigate.ts';
import type { InvestigationDecision } from '../../observer/types.ts';
import { redactSecrets } from '../../security/redact.ts';
import type { ResolvedAi } from '../ai/types.ts';
import { ensureWorkspace } from '../workspaces.ts';
import { parseChangeEvent, parseImpacts, repoMapping, unsupportedCitations, verifyLocations, fieldTail } from './shared.ts';

export interface InvestigateDeps {
  db: Database;
  config: WebConfig;
  /** Per-account override; falls back to the server environment. */
  agentCmd?: string | null;
  /** Hosted BYOK/managed AI resolved server-side; takes precedence over agentCmd. */
  ai?: ResolvedAi | null;
}

export interface InvestigateResult {
  investigationId: string;
  status: InvestigationRow['status'];
  classification: string | null;
  confidence: string | null;
  impactedFiles: number;
  deterministicImpacts: number;
}

function fallbackDecision(
  reason: string,
  repo: RepoRow,
  event: NonNullable<ReturnType<typeof parseChangeEvent>>,
): InvestigationDecision {
  return {
    repo: repo.full_name,
    eventId: event.id,
    provider: event.provider,
    classification: 'potentially_affected',
    confidence: 'low',
    summary: reason,
    citations: event.citations,
    impactedFiles: [],
    nextAction: 'monitor',
  };
}

/**
 * Runs the existing investigation contract for one drift event. A structurally
 * valid decision is accepted even if the agent process exits non-zero; a
 * missing decision fails safe and never unlocks remediation.
 */
export async function investigateDrift(
  deps: InvestigateDeps,
  drift: DriftRow,
  repo: RepoRow,
  report: (progress: number, message: string) => void,
): Promise<InvestigateResult> {
  const { db, config } = deps;
  const agentCmd = deps.agentCmd ?? repo.agent_cmd ?? config.agentCmd;
  const event = parseChangeEvent(drift.payload);
  if (!event) throw new Error('stored drift event is malformed');
  const impacts = parseImpacts(drift.impacts);

  const existing = db.prepare('SELECT * FROM investigations WHERE drift_id = ?').get(drift.id);
  const investigationId = existing ? String(existing.id) : newId('inv');
  const createdAt = existing ? String(existing.created_at) : nowIso();
  if (existing) {
    db.prepare(`
      UPDATE investigations SET status = 'running', error = NULL, started_at = ?, finished_at = NULL,
        decision = NULL, classification = NULL, confidence = NULL, summary = NULL, impacted_files = '[]', verified_locations = '[]'
      WHERE id = ?
    `).run(nowIso(), investigationId);
  } else {
    db.prepare(`
      INSERT INTO investigations (id, drift_id, repo_id, user_id, status, impacted_files, verified_locations, created_at, started_at)
      VALUES (?, ?, ?, ?, 'running', '[]', '[]', ?, ?)
    `).run(investigationId, drift.id, repo.id, repo.user_id, createdAt, nowIso());
  }
  const dir = join(config.dataDir, 'runs', repo.id, drift.id);
  await mkdir(dir, { recursive: true });
  const packetPath = join(dir, 'packet.json');
  const decisionPath = join(dir, 'decision.json');
  const logPath = join(dir, 'agent.log');
  const metaPath = join(dir, 'run.json');

  const packet = buildInvestigationPacket(repoMapping(repo), event, decisionPath);
  await writeFile(packetPath, `${JSON.stringify(packet, null, 2)}\n`, 'utf8');

  let decision: InvestigationDecision | null = null;
  let agentExit: number | null = null;
  let timedOut = false;
  let durationMs = 0;
  const reasons: string[] = [];

  if (deps.ai) {
    report(20, 'hosted AI is classifying the change');
    const prompt = [
      ...packet.instructions,
      'Return ONLY the decision JSON object, with no markdown fences or commentary.',
      'Deterministic evidence from the repository scan:',
      JSON.stringify({ impacts: impacts.map((i) => ({ file: i.contract.file, line: i.field.line, path: i.field.path, provider: i.contract.provider })), citations: event.citations }).slice(0, 12_000),
      'Packet:',
      JSON.stringify(packet).slice(0, 20_000),
    ].join('\n');
    try {
      const response = await deps.ai.adapter.complete({
        model: deps.ai.model,
        system: 'You are a careful API change investigator. Use only provided evidence. Never invent file paths or credentials.',
        messages: [{ role: 'user', content: redactSecrets(prompt) }],
        tools: [],
        maxOutputTokens: 2048,
      });
      const raw = response.content ?? '';
      const unwrapped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      decision = parseDecision(unwrapped);
      durationMs = Date.now() - Date.parse(createdAt);
      report(70, 'validating the agent decision');
    } catch (error) {
      reasons.push(`Hosted AI investigation failed: ${redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
    }
  } else if (agentCmd) {
    report(20, 'agent is reading the repository');
    const prompt = [
      'Read the investigation packet and determine whether this provider change affects the repository.',
      `Packet: ${packetPath}`,
      `Repository: ${repo.workspace}`,
      `Write the decision JSON to: ${decisionPath}`,
      'Classify as affected when cited evidence shows a real breakage OR a clear, low-risk adoption opportunity in existing usage. Otherwise use potentially_affected or not_affected.',
      'Cite files as repository-relative paths with an optional line number (for example src/client.ts:42).',
    ].join('\n');
    const run = await runAgentCommand(agentCmd, prompt, repo.workspace, logPath, config.agentTimeoutMs);
    agentExit = run.exit;
    timedOut = run.timedOut;
    durationMs = run.durationMs;
    report(70, 'validating the agent decision');
    try {
      decision = parseDecision(await readFile(decisionPath, 'utf8'));
    } catch {
      decision = null;
    }
  } else {
    reasons.push('No investigation agent is configured. Deterministic evidence is shown, but the impact is not classified.');
  }

  const normalized = decision
    ? normalizeDecision(decision, repoMapping(repo), event)
    : fallbackDecision(
      reasons[0] ?? `Investigation agent ${timedOut ? 'timed out' : `exited ${agentExit ?? 'via signal'}`} without a valid decision. Manual review required.`,
      repo,
      event,
    );

  const changedFields = [...new Set(
    impacts.length > 0
      ? impacts.map((impact) => fieldTail(impact.field.path))
      : event.drift.map((drift) => fieldTail(drift.path)),
  )].filter((name): name is string => name !== null);
  const verified = await verifyLocations(repo.workspace, normalized.impactedFiles, changedFields);
  const citationChecks = await verifyLocations(repo.workspace, normalized.citations, changedFields);
  const unknownCitations = unsupportedCitations(normalized.citations, event.citations, citationChecks);
  const status: InvestigationRow['status'] = decision ? 'succeeded' : 'needs_review';
  // When no agent is configured, default to needs_review for manual review
  // The discovering status is set during the discovery phase before investigation

  const runMeta = {
    agent: deps.ai ? `hosted:${deps.ai.mode}:${deps.ai.provider}` : agentCmd,
    exit: agentExit,
    timedOut,
    durationMs,
    decisionFound: decision !== null,
    deterministicImpacts: impacts.length,
    deterministicFiles: [...new Set(impacts.map((impact) => impact.contract.file))],
    conflict: decision !== null && normalized.classification === 'not_affected' && impacts.length > 0,
    citationsUnknown: unknownCitations,
    model: deps.ai ? deps.ai.model : (agentCmd ? extractModel(agentCmd) : null),
  };
  await writeFile(metaPath, `${JSON.stringify(runMeta, null, 2)}\n`, 'utf8');

  db.prepare(`
    UPDATE investigations SET status = ?, classification = ?, confidence = ?, summary = ?,
      impacted_files = ?, decision = ?, packet_path = ?, log_path = ?, run_meta = ?,
      verified_locations = ?, error = ?, finished_at = ?
    WHERE id = ?
  `).run(
    status,
    normalized.classification,
    normalized.confidence,
    normalized.summary,
    JSON.stringify(normalized.impactedFiles),
    JSON.stringify(normalized),
    packetPath,
    decision ? logPath : null,
    JSON.stringify(runMeta),
    JSON.stringify(verified),
    decision ? (timedOut ? 'agent timed out but produced a valid decision' : null) : (reasons[0] ?? null),
    nowIso(),
    investigationId,
  );

  report(95, 'recording investigation');
  return {
    investigationId,
    status,
    classification: normalized.classification,
    confidence: normalized.confidence,
    impactedFiles: verified.filter((entry) => entry.verified).length,
    deterministicImpacts: impacts.length,
  };
}

function extractModel(command: string): string | null {
  const match = /(?:^|\s)(?:-m|--model)[=\s]+([^\s]+)/.exec(command);
  return match ? match[1] : null;
}
