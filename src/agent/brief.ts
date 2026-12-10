import type { Impact } from '../contract/types.ts';
import type { DriftKind } from '../observer/types.ts';
import { parseSpec, responseShapes } from '../observer/specDiff.ts';

export interface BriefChange {
  kind: DriftKind;
  source: string;
  endpoint: string | null;
  eventPath: string;
  before: string | null;
  after: string | null;
  detail: string;
}

export interface BriefProperty {
  name: string;
  type: string;
}

export interface BriefTask {
  file: string;
  line: number;
  /** Field chain the code reads, e.g. `assets[0].purchase_cost`. */
  reads: string;
  confidence: Impact['confidence'];
  provider: string | null;
  changes: BriefChange[];
  /**
   * Type of the field in the new spec: `object` after a shape change,
   * `null` when the field is gone, `unknown` when the source is not a
   * machine readable spec.
   */
  newType: string | null;
  /** Properties of the new shape, empty for scalar changes. */
  newProperties: BriefProperty[];
}

export interface FixBrief {
  tasks: BriefTask[];
}

/**
 * Groups impacts into one task per read site and attaches the new spec
 * shape, so an agent knows not just where the code breaks but what the
 * field looks like now. Pure: the caller supplies the fetched bodies.
 */
export function buildBrief(
  impacts: readonly Impact[],
  newBodies: Readonly<Record<string, string>>,
): FixBrief {
  const tasks = new Map<string, BriefTask>();

  for (const impact of impacts) {
    const key = `${impact.contract.file}:${impact.field.line}:${impact.field.path}`;
    let task = tasks.get(key);
    if (!task) {
      task = {
        file: impact.contract.file,
        line: impact.field.line,
        reads: impact.field.path,
        confidence: impact.confidence,
        provider: impact.contract.provider,
        changes: [],
        newType: 'unknown',
        newProperties: [],
      };
      tasks.set(key, task);
    }

    const change = changeOf(impact);
    if (!task.changes.some((seen) => sameChange(seen, change))) {
      task.changes.push(change);
    }
    if (task.newType === 'unknown') {
      const shape = shapeOf(impact, newBodies);
      task.newType = shape.type;
      task.newProperties = shape.properties;
    }
  }

  return { tasks: [...tasks.values()] };
}

function changeOf(impact: Impact): BriefChange {
  const event = impact.event;
  const split = splitEndpoint(event.path);
  return {
    kind: event.kind,
    source: event.source,
    endpoint: split?.endpoint ?? null,
    eventPath: event.path,
    before: event.before,
    after: event.after,
    detail: event.detail,
  };
}

function sameChange(a: BriefChange, b: BriefChange): boolean {
  return a.eventPath === b.eventPath && a.detail === b.detail
    && a.before === b.before && a.after === b.after;
}

/**
 * Field shape in the new spec. Response schema events are resolved
 * against the fetched document; parameter and endpoint events have no
 * response shape to report, and changelog bodies are prose.
 */
function shapeOf(
  impact: Impact,
  newBodies: Readonly<Record<string, string>>,
): { type: string | null; properties: BriefProperty[] } {
  if (impact.event.category !== 'schema') {
    return { type: 'unknown', properties: [] };
  }
  const doc = parseSpec(newBodies[impact.event.source] ?? '');
  if (!doc) return { type: 'unknown', properties: [] };

  const split = splitEndpoint(impact.event.path);
  if (!split) return { type: 'unknown', properties: [] };
  const shapes = responseShapes(doc, split.endpoint);
  const exact = shapes[impact.event.path];
  if (!exact) return { type: null, properties: [] };

  const properties: BriefProperty[] = [];
  for (const [key, flat] of Object.entries(shapes)) {
    if (key === impact.event.path) continue;
    const child = childOf(key, impact.event.path);
    if (child) properties.push({ name: child, type: flat.type });
  }
  return { type: exact.type, properties };
}

/** `...purchase_cost.amount` and `...assets[].x` -> `amount`, `x`. */
function childOf(key: string, parent: string): string | null {
  let rest: string;
  if (key.startsWith(`${parent}.`)) rest = key.slice(parent.length + 1);
  else if (key.startsWith(`${parent}[]`)) rest = key.slice(parent.length + 2);
  else return null;
  const name = rest.replace(/^\./, '');
  return name || null;
}

/** `GET /pets 200[].status` splits into endpoint and remainder. */
function splitEndpoint(path: string): { endpoint: string; rest: string } | null {
  const first = path.indexOf(' ');
  const second = first < 0 ? -1 : path.indexOf(' ', first + 1);
  if (second < 0) return null;
  return { endpoint: path.slice(0, second), rest: path.slice(second + 1) };
}
