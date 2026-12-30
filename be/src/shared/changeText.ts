import { endpointOf, parseChangeEvent } from '../backend/pipeline/shared.ts';
import type { DriftView } from '../backend/models.ts';

/**
 * Shared change-text formatting used by the backend API and its clients.
 * Pure presentation helpers over stored drift payloads; the original
 * evidence remains untouched in storage.
 */

/**
 * Presentation-only cleanup for provider-supplied change text. Changelog
 * entries carry raw upstream HTML; strip tags and decode the common entities
 * so the table shows readable prose. The original evidence stays untouched
 * in the stored payload and is shown raw (escaped) in the detail view.
 */
export function cleanChangeText(value: string | null, maxChars = 90): string {
  if (!value) return '';
  const text = value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
}

/** True when a drift entry is prose (changelog/docs) rather than a structured field change. */
export function isTextChange(change: { category: string; before: string | null; after: string | null }): boolean {
  return change.category === 'changelog' || change.category === 'docs' || change.category === 'release'
    || /<\/?[a-z][\s\S]*?>/i.test(change.before ?? '')
    || /<\/?[a-z][\s\S]*?>/i.test(change.after ?? '');
}

export function driftHeadline(drift: DriftView): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  if (first && !isTextChange(first)) return endpointOf(first.path);
  if (first) return `${drift.provider} changelog updated`;
  return cleanChangeText(drift.summary, 60) || drift.provider;
}

export function driftChangeLine(drift: DriftView): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  if (!first) return cleanChangeText(drift.summary, 110);
  if (isTextChange(first)) {
    const excerpt = cleanChangeText(first.after ?? first.before ?? first.detail, 110);
    const parts = [first.detail, excerpt].filter(Boolean);
    return parts.join(': ');
  }
  const before = first.before === null ? 'absent' : cleanChangeText(first.before, 40);
  const after = first.after === null ? 'removed' : cleanChangeText(first.after, 40);
  return `${first.path.split(' ').pop() ?? first.path}: ${before} → ${after} (${first.detail})`;
}

export function driftPath(drift: DriftView): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  return first?.path.split(' ').pop() ?? '';
}
