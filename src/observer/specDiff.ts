import type { DriftEvent } from './types.ts';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];
const MAX_DEPTH = 12;

export interface Flat {
  type: string;
  required: boolean;
  /** Optional description for documenting behavior changes. */
  description?: string;
  /** Explicit spec annotation for documented breaking behavior changes. */
  breakingFlag?: boolean;
}

export type Doc = Record<string, unknown>;
type FlatMap = Map<string, Flat>;

/** Parses an OpenAPI/Swagger document, null when it is not JSON spec. */
export function parseSpec(text: string): Doc | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.paths)) return null;
  return parsed;
}

/** The operation object for `METHOD /path`, null when the spec has none. */
export function operationFor(doc: Doc, endpoint: string): Record<string, unknown> | null {
  const space = endpoint.indexOf(' ');
  if (space < 0) return null;
  const method = endpoint.slice(0, space).toLowerCase();
  const path = endpoint.slice(space + 1);
  const paths = doc.paths;
  if (!isRecord(paths)) return null;
  const rawItem = paths[path];
  if (!isRecord(rawItem)) return null;
  const item = resolve(doc, rawItem, 0);
  if (!item) return null;
  const op = item[method];
  return isRecord(op) ? op : null;
}

/**
 * Flattened response field shapes for one endpoint, the same map the
 * diff compares, exposed so an agent brief can show the new shape.
 */
export function responseShapes(doc: Doc, endpoint: string): Record<string, Flat> {
  const op = operationFor(doc, endpoint);
  if (!op) return {};
  const into: FlatMap = new Map();
  collectResponses(doc, endpoint, op, into, 0);
  return Object.fromEntries(into);
}

/**
 * Every response shape in the document, across all endpoints, so a
 * conformance check can ask whether a field exists anywhere in the spec
 * instead of guessing which endpoint a call site hits.
 */
export function allResponseShapes(doc: Doc): Record<string, Flat> {
  const into: FlatMap = new Map();
  const paths = doc.paths;
  if (!isRecord(paths)) return {};
  for (const [path, rawItem] of Object.entries(paths)) {
    if (!isRecord(rawItem)) continue;
    const item = resolve(doc, rawItem, 0);
    if (!item) continue;
    for (const method of METHODS) {
      const rawOp = item[method];
      if (!isRecord(rawOp)) continue;
      collectResponses(doc, `${method.toUpperCase()} ${path}`, rawOp, into, 0);
    }
  }
  return Object.fromEntries(into);
}

/**
 * Structural diff of two parsed specs. Endpoints, request parameters, and
 * response schema properties are flattened into comparable maps, then
 * compared with breaking, warning, and info severity.
 */
export function diffSpec(
  source: string,
  before: Doc,
  after: Doc,
): DriftEvent[] {
  const events: DriftEvent[] = [];
  const a = collect(before);
  const b = collect(after);

  for (const endpoint of a.endpoints) {
    if (!b.endpoints.has(endpoint)) {
      events.push(event(source, 'breaking', 'endpoint', endpoint, 'present', 'removed',
        'endpoint removed, calls to it will fail'));
    }
  }
  for (const endpoint of b.endpoints) {
    if (!a.endpoints.has(endpoint)) {
      events.push(event(source, 'info', 'endpoint', endpoint, null, 'present',
        'endpoint added'));
    }
  }

  diffFlats(source, 'parameter', a.params, b.params, true, events);
  diffFlats(source, 'schema', a.responses, b.responses, false, events);
  return events;
}

interface Collected {
  endpoints: Set<string>;
  params: FlatMap;
  responses: FlatMap;
}

function collect(doc: Doc): Collected {
  const out: Collected = {
    endpoints: new Set(),
    params: new Map(),
    responses: new Map(),
  };
  const paths = doc.paths;
  if (!isRecord(paths)) return out;

  for (const [path, rawItem] of Object.entries(paths)) {
    if (!isRecord(rawItem)) continue;
    const item = resolve(doc, rawItem, 0);
    if (!item) continue;

    for (const method of METHODS) {
      const rawOp = item[method];
      if (!isRecord(rawOp)) continue;
      const endpoint = `${method.toUpperCase()} ${path}`;
      out.endpoints.add(endpoint);

      const shared = Array.isArray(item.parameters) ? item.parameters : [];
      const own = Array.isArray(rawOp.parameters) ? rawOp.parameters : [];
      for (const raw of [...shared, ...own]) {
        if (!isRecord(raw)) continue;
        const param = resolve(doc, raw, 0);
        if (!param || typeof param.name !== 'string') continue;
        const key = `${endpoint} ${String(param.in ?? 'query')}.${param.name}`;
        out.params.set(key, {
          type: typeOf(isRecord(param.schema) ? resolve(doc, param.schema, 0) : null),
          required: param.required === true,
        });
      }

      collectResponses(doc, endpoint, rawOp, out.responses, 0);
    }
  }
  return out;
}

function collectResponses(
  doc: Doc,
  endpoint: string,
  op: Record<string, unknown>,
  into: FlatMap,
  depth: number,
): void {
  const responses = op.responses;
  if (!isRecord(responses)) return;

  for (const [code, raw] of Object.entries(responses)) {
    if (!/^2/.test(code)) continue;
    const response = isRecord(raw) ? resolve(doc, raw, depth) : null;
    if (!response) continue;

    // Swagger 2.0 puts the schema on the response, OpenAPI 3 wraps it in content.
    if (isRecord(response.schema)) {
      flatten(doc, response.schema, `${endpoint} ${code}`, true, into, depth);
      continue;
    }

    const content = response.content;
    if (!isRecord(content)) continue;
    const media = firstJson(content);
    if (!media || !isRecord(media.schema)) continue;
    flatten(doc, media.schema, `${endpoint} ${code}`, true, into, depth);
  }
}

function firstJson(content: Record<string, unknown>): Record<string, unknown> | null {
  const json = content['application/json'];
  if (isRecord(json)) return json;
  const first = Object.values(content)[0];
  return isRecord(first) ? first : null;
}

/** Flattens an object schema into `path.to.property` entries with types. */
function flatten(
  doc: Doc,
  rawSchema: unknown,
  prefix: string,
  parentRequired: boolean,
  into: FlatMap,
  depth: number,
): void {
  if (depth > MAX_DEPTH) return;
  const schema = isRecord(rawSchema) ? resolve(doc, rawSchema, depth) : null;
  if (!schema) return;

  const items = schema.items;
  if (isRecord(items)) {
    flatten(doc, items, `${prefix}[]`, parentRequired, into, depth + 1);
  }

  const properties = schema.properties;
  if (!isRecord(properties)) return;
  const required = Array.isArray(schema.required) ? schema.required : [];

  for (const [name, rawProp] of Object.entries(properties)) {
    const prop = isRecord(rawProp) ? resolve(doc, rawProp, depth + 1) : null;
    if (!prop) continue;
    const key = `${prefix}.${name}`;
    const isRequired = parentRequired && required.includes(name);
    into.set(key, {
      type: typeOf(prop),
      required: isRequired,
      ...(typeof prop.description === 'string' ? { description: prop.description } : {}),
      ...(prop['x-breaking-change'] === true ? { breakingFlag: true } : {}),
    });
    flatten(doc, prop, key, isRequired, into, depth + 1);
  }
}

function diffFlats(
  source: string,
  category: 'parameter' | 'schema',
  before: FlatMap,
  after: FlatMap,
  isRequest: boolean,
  events: DriftEvent[],
): void {
  for (const [key, old] of before) {
    const current = after.get(key);
    if (!current) {
      events.push(event(source, 'breaking', category, key,
        `${old.type}${old.required ? ', required' : ''}`, null,
        isRequest ? 'request parameter removed' : 'response property removed'));
      continue;
    }
    if (current.type !== old.type) {
      events.push(event(source, 'breaking', category, key,
        old.type, current.type, 'type changed'));
      continue;
    }
    if (current.breakingFlag === true && old.breakingFlag !== true) {
      events.push(event(source, 'breaking', category, key,
        old.description ?? old.type, current.description ?? current.type,
        'documented breaking behavior change (field now covers additional values)'));
      continue;
    }
    if (current.required !== old.required) {
      const nowRequired = current.required;
      const kind = isRequest
        ? (nowRequired ? 'breaking' : 'warning')
        : (nowRequired ? 'info' : 'warning');
      events.push(event(source, kind, category, key,
        old.required ? 'required' : 'optional',
        nowRequired ? 'required' : 'optional',
        isRequest ? 'request requirement changed' : 'response guarantee changed'));
    }
  }

  for (const [key, current] of after) {
    if (before.has(key)) continue;
    if (isRequest && current.required) {
      events.push(event(source, 'breaking', category, key, null,
        `${current.type}, required`, 'new required request parameter'));
      continue;
    }
    events.push(event(source, 'info', category, key, null,
      `${current.type}${current.required ? ', required' : ''}`,
      isRequest ? 'request parameter added' : 'response property added'));
  }
}

function event(
  source: string,
  kind: DriftEvent['kind'],
  category: DriftEvent['category'],
  path: string,
  before: string | null,
  after: string | null,
  detail: string,
): DriftEvent {
  return { source, kind, category, path, before, after, detail };
}

function typeOf(schema: Record<string, unknown> | null): string {
  if (!schema) return 'unknown';
  if (Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf)) {
    const variants = [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
    const names = variants
      .filter(isRecord)
      .map((variant) => typeOf(variant));
    if (names.length > 0) return [...new Set(names)].join(' | ');
  }
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  if (typeof schema.type === 'string') return schema.type;
  if (isRecord(schema.properties)) return 'object';
  if (schema.items !== undefined) return 'array';
  return 'unknown';
}

function resolve(
  doc: Doc,
  node: Record<string, unknown>,
  depth: number,
): Record<string, unknown> | null {
  if (depth > MAX_DEPTH) return null;
  const ref = node.$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return node;
  let current: unknown = doc;
  for (const part of ref.slice(2).split('/')) {
    if (!isRecord(current)) return null;
    current = current[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return isRecord(current) ? current : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Shared with the agent fixture builder, which reads the same schemas.
export { resolve as resolveRef, isRecord };
