import type { DriftEvent } from './types.ts';

const BREAKING = /\b(deprecat\w*|sunset|breaking|remov(e|al|ed)|discontinu\w*|end[ -]of[ -]life|eol|no longer|migration required|incompatib\w*)\b/i;
const WARNING = /\b(schedule[d]?|effective|will change|phase[ -]out|beta|preview|upgrade|version v?\d|notice)\b/i;

/**
 * Line level diff for changelogs and docs: new entries are classified by
 * keyword, because a changelog is prose and only its wording carries
 * severity.
 */
export function diffText(
  source: string,
  before: string,
  after: string,
): DriftEvent[] {
  if (before === after) return [];

  const oldLines = new Set(before.split('\n'));
  const added = after
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !oldLines.has(line));

  if (added.length === 0) {
    return [event(source, 'info',
      `${before.split('\n').length} -> ${after.split('\n').length} lines`,
      'content changed without any new entry')];
  }

  return added.slice(0, 50).map((line) => {
    const kind = BREAKING.test(line)
      ? 'breaking'
      : WARNING.test(line)
        ? 'warning'
        : 'info';
    return event(source, kind, line, kind === 'breaking'
      ? 'this entry names a removal or sunset'
      : kind === 'warning'
        ? 'this entry announces a scheduled change'
        : 'new changelog entry');
  });
}

function event(
  source: string,
  kind: DriftEvent['kind'],
  after: string,
  detail: string,
): DriftEvent {
  return {
    source,
    kind,
    category: 'changelog',
    path: source,
    before: null,
    after,
    detail,
  };
}
