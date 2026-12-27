import type {
  InvestigationDecision,
  InvestigationRecord,
  NormalizedChangeEvent,
  RepoMapping,
} from '../observer/types.ts';

export interface InvestigationPacket {
  version: 1;
  generatedAt: string;
  repo: RepoMapping;
  event: NormalizedChangeEvent;
  instructions: string[];
  decisionPath: string;
}

export function buildInvestigationPacket(
  repo: RepoMapping,
  event: NormalizedChangeEvent,
  decisionPath: string,
  generatedAt: string = new Date().toISOString(),
): InvestigationPacket {
  return {
    version: 1,
    generatedAt,
    repo,
    event,
    instructions: [
      'You are investigating whether a provider change affects this customer repository.',
      'Use only the evidence cited in the change event. Do not invent that an API changed.',
      'Inspect the repository to determine impact. Static scan/contracts are hints, not the boundary.',
      'Classify as not_affected, potentially_affected, or affected.',
      'Affected means a code change is warranted now: either a breaking/incompatible change, or a clearly safe adoption of a new provider feature/API that the repo already uses and would benefit from. Potentially_affected means monitor/review; not_affected means no fix.',
      'For non-breaking/new-feature events, only mark affected when the adoption is concrete, low-risk, and evidenced by the repo\'s existing usage. Do not speculate.',
      'Cite the event evidence you relied on in citations.',
      `Write your decision as JSON to ${decisionPath} with shape: {"repo","eventId","provider","classification","confidence","summary","citations","impactedFiles","nextAction"}.`,
      'nextAction must be one of: none, monitor, remediate. Use remediate only for affected.',
    ],
    decisionPath,
  };
}

export function parseDecision(text: string): InvestigationDecision | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return null;
    const classification = asClassification(parsed.classification);
    const confidence = asConfidence(parsed.confidence);
    const nextAction = asNextAction(parsed.nextAction);
    if (!classification || !confidence || !nextAction) return null;
    if (typeof parsed.repo !== 'string' || typeof parsed.eventId !== 'string' || typeof parsed.provider !== 'string') return null;
    if (typeof parsed.summary !== 'string') return null;
    return {
      repo: parsed.repo,
      eventId: parsed.eventId,
      provider: parsed.provider,
      classification,
      confidence,
      summary: parsed.summary,
      citations: stringArray(parsed.citations),
      impactedFiles: stringArray(parsed.impactedFiles),
      nextAction,
    };
  } catch {
    return null;
  }
}

export function normalizeDecision(
  decision: InvestigationDecision,
  repo: RepoMapping,
  event: NormalizedChangeEvent,
): InvestigationDecision {
  const nextAction = decision.classification === 'affected'
    ? 'remediate'
    : decision.classification === 'potentially_affected'
      ? (decision.nextAction === 'remediate' ? 'monitor' : decision.nextAction)
      : 'none';
  const citations = decision.citations.length > 0 ? decision.citations : event.citations;
  return {
    ...decision,
    repo: repo.name,
    eventId: event.id,
    provider: event.provider,
    nextAction: decision.classification === 'not_affected' ? 'none' : nextAction,
    citations,
    impactedFiles: unique(decision.impactedFiles),
  };
}

export function shouldRemediate(decision: InvestigationDecision): boolean {
  return decision.classification === 'affected' && decision.nextAction === 'remediate';
}

export function makeRecord(
  event: NormalizedChangeEvent,
  decisions: readonly InvestigationDecision[],
  investigatedAt: string = new Date().toISOString(),
): InvestigationRecord {
  return { version: 1, investigatedAt, event, decisions: [...decisions] };
}

export function renderInvestigationMarkdown(record: InvestigationRecord): string {
  const lines: string[] = [
    `# Investigation: ${record.event.provider}`,
    '',
    `- Event: ${record.event.id}`,
    `- Signal: ${record.event.signal}`,
    `- Source: ${record.event.sourceKind} ${record.event.sourceId}`,
    `- Detected: ${record.event.detectedAt}`,
    `- Summary: ${record.event.summary}`,
    '',
    '## Evidence',
  ];
  for (const citation of record.event.citations) lines.push(`- ${citation}`);
  if (record.event.before) {
    lines.push(`- before: ${record.event.before.snapshotId} (${record.event.before.fetchedAt})`);
  }
  lines.push(`- after: ${record.event.after.snapshotId} (${record.event.after.fetchedAt})`);
  lines.push('', '## Decisions', '');
  for (const decision of record.decisions) {
    lines.push(`### ${decision.repo} — ${decision.classification}`);
    lines.push(`- confidence: ${decision.confidence}`);
    lines.push(`- next action: ${decision.nextAction}`);
    lines.push(`- summary: ${decision.summary}`);
    if (decision.impactedFiles.length > 0) {
      lines.push('- impacted files:');
      for (const file of decision.impactedFiles) lines.push(`  - ${file}`);
    }
    if (decision.citations.length > 0) {
      lines.push('- citations:');
      for (const citation of decision.citations) lines.push(`  - ${citation}`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function asClassification(value: unknown): InvestigationDecision['classification'] | null {
  return value === 'not_affected' || value === 'potentially_affected' || value === 'affected' ? value : null;
}
function asConfidence(value: unknown): InvestigationDecision['confidence'] | null {
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  if (typeof value === 'number') {
    if (value >= 0.8) return 'high';
    if (value >= 0.5) return 'medium';
    return 'low';
  }
  return null;
}
function asNextAction(value: unknown): InvestigationDecision['nextAction'] | null {
  if (value === 'none' || value === 'monitor' || value === 'remediate') return value;
  if (value === 'no_action' || value === 'no-op') return 'none';
  return null;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}
function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}
