import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffSpec, parseSpec } from '../src/observer/specDiff.ts';
import type { DriftEvent } from '../src/observer/types.ts';

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON object');
  }
  return value;
}

const BASE_PATHS = {
  '/v1/charges': {
    get: {
      parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } },
      ],
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['id'],
                properties: {
                  id: { type: 'string' },
                  email: { type: 'string' },
                  meta: {
                    type: 'object',
                    properties: { count: { type: 'integer' } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  '/v1/refunds': {
    get: {
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Refund' },
            },
          },
        },
      },
    },
  },
};

function spec(paths: unknown): string {
  return JSON.stringify({
    openapi: '3.0.0',
    paths,
    components: {
      schemas: {
        Refund: { type: 'object', properties: { amount: { type: 'integer' } } },
      },
    },
  });
}

function clonePaths(): typeof BASE_PATHS {
  return structuredClone(BASE_PATHS);
}

/** Navigates to the charge response schema without type assertions. */
function chargeSchema(paths: unknown): Record<string, unknown> {
  const root = record(paths);
  const item = record(record(root['/v1/charges']).get);
  const responses = record(item.responses);
  const ok = record(responses['200']);
  const content = record(ok.content);
  const json = record(content['application/json']);
  return record(json.schema);
}

function chargeParams(paths: unknown): Record<string, unknown>[] {
  const root = record(paths);
  const item = record(record(root['/v1/charges']).get);
  return (item.parameters as unknown[]).map((param) => record(param));
}

function matching(events: readonly DriftEvent[], path: string): DriftEvent[] {
  return events.filter((event) => event.path.includes(path));
}

test('parseSpec rejects non JSON and non spec payloads', () => {
  assert.equal(parseSpec('not json'), null);
  assert.equal(parseSpec('{"swagger":"2.0"}'), null);
  assert.ok(parseSpec(spec(BASE_PATHS)));
});

test('diffSpec: removed endpoint is breaking', () => {
  const before = parseSpec(spec(BASE_PATHS));
  const partial = clonePaths();
  delete record(partial)['/v1/refunds'];
  const after = parseSpec(spec(partial));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);
  const endpoint = matching(events, 'GET /v1/refunds')
    .filter((event) => event.category === 'endpoint');
  assert.equal(endpoint.length, 1);
  assert.equal(endpoint[0].kind, 'breaking');

  const schema = matching(events, 'GET /v1/refunds')
    .filter((event) => event.category === 'schema');
  assert.equal(schema.length, 1);
  assert.equal(schema[0].kind, 'breaking');
});

test('diffSpec: added endpoint is info', () => {
  const partial = clonePaths();
  delete record(partial)['/v1/refunds'];
  const before = parseSpec(spec(partial));
  const after = parseSpec(spec(BASE_PATHS));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);
  const added = matching(events, 'GET /v1/refunds')
    .filter((event) => event.category === 'endpoint');
  assert.equal(added.length, 1);
  assert.equal(added[0].kind, 'info');
});

test('diffSpec: type change breaks, added optional property is info', () => {
  const before = parseSpec(spec(BASE_PATHS));
  const changed = clonePaths();
  const schema = chargeSchema(changed);
  const properties = record(schema.properties);
  properties.email = { type: 'number' };
  properties.account_status = { type: 'string' };
  const after = parseSpec(spec(changed));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);

  const email = matching(events, 'email');
  assert.equal(email.length, 1);
  assert.equal(email[0].kind, 'breaking');
  assert.equal(email[0].before, 'string');
  assert.equal(email[0].after, 'number');

  const added = matching(events, 'account_status');
  assert.equal(added.length, 1);
  assert.equal(added[0].kind, 'info');
});

test('diffSpec: newly required parameter is breaking', () => {
  const before = parseSpec(spec(BASE_PATHS));
  const changed = clonePaths();
  chargeParams(changed)[0].required = true;
  const after = parseSpec(spec(changed));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);
  const param = matching(events, 'query.limit');
  assert.equal(param.length, 1);
  assert.equal(param[0].kind, 'breaking');
  assert.match(param[0].detail, /requirement changed/);
});

test('diffSpec: removed nested property is breaking', () => {
  const before = parseSpec(spec(BASE_PATHS));
  const changed = clonePaths();
  const meta = record(record(chargeSchema(changed).properties).meta);
  delete record(meta.properties).count;
  const after = parseSpec(spec(changed));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);
  const nested = matching(events, 'meta.count');
  assert.equal(nested.length, 1);
  assert.equal(nested[0].kind, 'breaking');
});

test('diffSpec: identical specs produce no events', () => {
  const before = parseSpec(spec(BASE_PATHS));
  assert.ok(before);
  const after = parseSpec(JSON.stringify(before));
  assert.ok(after);
  assert.deepEqual(diffSpec('demo:spec', before, after), []);
});

test('diffSpec: swagger 2.0 response schemas and array items are diffed', () => {
  const make = (statusType: string): string => JSON.stringify({
    swagger: '2.0',
    paths: {
      '/pets': {
        get: {
          responses: {
            '200': { schema: { type: 'array', items: { $ref: '#/definitions/Pet' } } },
          },
        },
      },
    },
    definitions: {
      Pet: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string' }, status: { type: statusType } },
      },
    },
  });

  const before = parseSpec(make('string'));
  const after = parseSpec(make('number'));
  assert.ok(before && after);

  const events = diffSpec('demo:spec', before, after);
  const changed = events.filter(
    (event) => event.path.includes('status') && event.kind === 'breaking',
  );
  assert.equal(changed.length, 1);
  assert.equal(changed[0].before, 'string');
  assert.equal(changed[0].after, 'number');
  assert.match(changed[0].path, /200\[\]\.status$/);
});

test('x-breaking-change annotation surfaces documented behavior changes', () => {
  const make = (after: boolean) => ({
    openapi: '3.0.0',
    paths: {
      '/webhooks/account.updated': {
        post: {
          responses: {
            200: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      requirements: {
                        type: 'object',
                        properties: {
                          errors: {
                            type: 'array',
                            description: after ? 'includes eventually_due' : 'only currently_due',
                            ...(after ? { 'x-breaking-change': true } : {}),
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  const before = parseSpec(JSON.stringify(make(false)));
  const after = parseSpec(JSON.stringify(make(true)));
  assert.ok(before && after);
  const events = diffSpec('Stripe:spec', before, after);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.kind, 'breaking');
  assert.equal(events[0]?.before, 'only currently_due');
  assert.equal(events[0]?.after, 'includes eventually_due');
  assert.match(events[0]?.path ?? '', /requirements\.errors$/);
});
