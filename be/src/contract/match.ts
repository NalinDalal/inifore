import type { DriftEvent } from '../observer/types.ts';
import { matchText } from '../providers.ts';
import type { Contract, FieldExpectation, Impact } from './types.ts';

const BINDABLE = new Set(['breaking', 'warning']);

/**
 * Ties drift events to the exact code that reads the affected field.
 * A contract only matches when its provider agrees with the event's, so a
 * Stripe change never points at a Twilio call site.
 */
export function matchImpacts(
  contracts: readonly Contract[],
  events: readonly DriftEvent[],
): Impact[] {
  const out: Impact[] = [];

  for (const event of events) {
    if (!BINDABLE.has(event.kind)) continue;
    const tail = fieldTail(event.path);
    if (!tail) continue;
    const provider = providerOf(event);

    for (const contract of contracts) {
      if (contract.provider && provider && contract.provider !== provider) {
        continue;
      }
      for (const field of contract.fields) {
        const confidence = matchConfidence(field.path, tail);
        if (!confidence) continue;
        out.push({ event, contract, field, confidence });
      }
    }
  }

  return out;
}

/** `GET /pets 200[].status` and `query.force` both end in a field name. */
export function fieldTail(path: string): string | null {
  const last = path.split(' ').pop() ?? '';
  const cleaned = last.replace(/\[\]/g, '');
  const segments = cleaned.split('.');
  const tail = segments[segments.length - 1];
  if (!tail || segments.length < 2) return null;
  if (/^\d+$/.test(tail)) return null;
  return tail;
}

function matchConfidence(fieldPath: string, tail: string): Impact['confidence'] | null {
  if (fieldPath === tail) return 'exact';
  if (fieldPath.endsWith(`.${tail}`)) return 'field';
  return null;
}

function providerOf(event: DriftEvent): string | null {
  const named = matchText(event.source);
  if (named) return named;
  if (/^[a-z]+:\/\//i.test(event.source)) return null;
  const [head] = event.source.split(':');
  return head.includes('.') ? null : head;
}
