import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DriftEvent } from '../src/observer/types.ts';
import type { Contract, FieldExpectation, Impact } from '../src/contract/types.ts';
import { buildBrief } from '../src/agent/brief.ts';

const SPEC_SOURCE = 'http://127.0.0.1:8899/spec.json';

/** GET /assets returns assets[].purchase_cost as {amount, currency}. */
const NEW_SPEC = JSON.stringify({
  paths: {
    '/assets': {
      get: {
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    assets: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          purchase_cost: {
                            type: 'object',
                            properties: {
                              amount: { type: 'number' },
                              currency: { type: 'string' },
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
    },
  },
});

function schemaEvent(path: string, overrides: Partial<DriftEvent> = {}): DriftEvent {
  return {
    source: SPEC_SOURCE,
    kind: 'breaking',
    category: 'schema',
    path,
    before: 'number',
    after: 'object',
    detail: 'type changed',
    ...overrides,
  };
}

function impact(
  event: DriftEvent,
  fieldPath = 'assets[0].purchase_cost',
  line = 15,
): Impact {
  const field: FieldExpectation = { path: fieldPath, type: 'unknown', line };
  const contract: Contract = {
    file: 'src/report.mjs',
    line: 15,
    source: 'property-access',
    provider: 'Zendesk',
    target: 'https://acme.zendesk.com/api/v2/it_asset_management/assets',
    snippet: 'const data = await res.json();',
    fields: [field],
  };
  return { event, contract, field, confidence: 'field' };
}

test('buildBrief groups impacts on one read site into a single task', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost')),
    impact(schemaEvent('PATCH /assets 200.assets[].purchase_cost')),
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost', { after: null })),
  ];

  const brief = buildBrief(impacts, { [SPEC_SOURCE]: NEW_SPEC });

  assert.equal(brief.tasks.length, 1);
  const task = brief.tasks[0];
  assert.equal(task.file, 'src/report.mjs');
  assert.equal(task.line, 15);
  assert.equal(task.reads, 'assets[0].purchase_cost');
  assert.equal(task.provider, 'Zendesk');
  assert.equal(task.changes.length, 3);
  assert.equal(task.changes[0].endpoint, 'GET /assets');
  assert.equal(task.changes[1].endpoint, 'PATCH /assets');
});

test('buildBrief reports the new type and its properties from the spec', () => {
  const brief = buildBrief(
    [impact(schemaEvent('GET /assets 200.assets[].purchase_cost'))],
    { [SPEC_SOURCE]: NEW_SPEC },
  );

  const task = brief.tasks[0];
  assert.equal(task.newType, 'object');
  assert.deepEqual(
    task.newProperties.map((prop) => `${prop.name}:${prop.type}`),
    ['amount:number', 'currency:string'],
  );
});

test('buildBrief deduplicates identical changes on one read site', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost')),
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost')),
  ];

  const brief = buildBrief(impacts, { [SPEC_SOURCE]: NEW_SPEC });

  assert.equal(brief.tasks[0].changes.length, 1);
});

test('buildBrief marks non-spec sources as unknown shape', () => {
  const changelog: DriftEvent = {
    source: 'Zendesk:changelog',
    kind: 'breaking',
    category: 'changelog',
    path: 'Zendesk:changelog',
    before: null,
    after: 'purchase_cost becomes an object',
    detail: 'this entry names a removal or sunset',
  };

  const brief = buildBrief([impact(changelog, 'assets[0].purchase_cost')], {});

  assert.equal(brief.tasks[0].newType, 'unknown');
  assert.deepEqual(brief.tasks[0].newProperties, []);
});

test('buildBrief keeps separate read sites as separate tasks', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost'), 'assets[0].purchase_cost', 15),
    impact(schemaEvent('GET /assets 200.assets[].asset_tag'), 'assets[0].asset_tag', 18),
  ];

  const brief = buildBrief(impacts, { [SPEC_SOURCE]: NEW_SPEC });

  assert.equal(brief.tasks.length, 2);
  assert.deepEqual(brief.tasks.map((task) => task.line), [15, 18]);
});
