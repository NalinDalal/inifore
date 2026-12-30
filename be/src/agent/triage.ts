import type { NormalizedChangeEvent } from '../observer/types.ts';

export interface TriageItem {
  eventId: string;
  provider: string;
  signal: string;
  priority: 'p0' | 'p1' | 'p2';
  action: 'investigate' | 'monitor' | 'ignore';
  reason: string;
  citations: string[];
}

export interface TriagePlan {
  version: 1;
  generatedAt: string;
  model?: string;
  summary: string;
  items: TriageItem[];
}

export function buildTriagePacket(events: readonly NormalizedChangeEvent[], outPath: string): {
  version: 1;
  generatedAt: string;
  instructions: string[];
  events: NormalizedChangeEvent[];
  outPath: string;
} {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    instructions: [
      'You are triaging provider change events for Inifore.',
      'Use only the provided event evidence. Do not invent changes or impacts.',
      'Prioritize by likely customer impact and urgency (breaking spec/runtime > announcement).',
      'For each event output priority (p0|p1|p2), action (investigate|monitor|ignore), reason, and citations.',
      `Write JSON to ${outPath} with shape {"version":1,"generatedAt","summary","items":[{"eventId","provider","signal","priority","action","reason","citations"}]}.`,
    ],
    events: [...events],
    outPath,
  };
}

export function parseTriagePlan(text: string): TriagePlan | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !Array.isArray(parsed.items)) return null;
    const items = parsed.items.flatMap((item) => {
      if (!isRecord(item)) return [];
      if (typeof item.eventId !== 'string' || typeof item.provider !== 'string') return [];
      const priority = item.priority === 'p0' || item.priority === 'p1' || item.priority === 'p2' ? item.priority : 'p2';
      const action = item.action === 'investigate' || item.action === 'monitor' || item.action === 'ignore' ? item.action : 'monitor';
      return [{
        eventId: item.eventId,
        provider: item.provider,
        signal: typeof item.signal === 'string' ? item.signal : 'unknown',
        priority,
        action,
        reason: typeof item.reason === 'string' ? item.reason : '',
        citations: Array.isArray(item.citations) ? item.citations.filter((c): c is string => typeof c === 'string') : [],
      }];
    });
    return {
      version: 1,
      generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : new Date().toISOString(),
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      items,
    };
  } catch {
    return null;
  }
}

export function fallbackTriage(events: readonly NormalizedChangeEvent[]): TriagePlan {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    summary: 'Deterministic fallback triage (no agent): investigate breaking/spec events, monitor the rest.',
    items: events.map((event) => {
      const breaking = event.drift.some((d) => d.kind === 'breaking');
      return {
        eventId: event.id,
        provider: event.provider,
        signal: event.signal,
        priority: breaking ? 'p0' : event.signal === 'spec' ? 'p1' : 'p2',
        action: breaking || event.signal === 'spec' ? 'investigate' : 'monitor',
        reason: breaking ? 'Contains breaking drift.' : 'No breaking drift; monitor.',
        citations: event.citations,
      };
    }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
