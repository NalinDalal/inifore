import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPacket, renderPacket, extractTestTitles } from '../src/agent/packet.ts';
import type { Contract, FieldExpectation, Impact } from '../src/contract/types.ts';
import type { DriftEvent } from '../src/observer/types.ts';

const SPEC_SOURCE = 'http://127.0.0.1:8899/spec.json';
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

function schemaEvent(path: string): DriftEvent {
  return {
    source: SPEC_SOURCE,
    kind: 'breaking',
    category: 'schema',
    path,
    before: 'number',
    after: 'object',
    detail: 'type changed',
  };
}

function impact(fieldPath = 'assets[0].purchase_cost', line = 16): Impact {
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
  return { event: schemaEvent('GET /assets 200.assets[].purchase_cost'), contract, field, confidence: 'field' };
}

test('buildPacket includes source, tests, criteria, and representative fixture', () => {
  const packet = buildPacket({
    repo: '/tmp/demo',
    testCommand: 'npm test',
    impacts: [impact()],
    contracts: [impact().contract],
    bodies: { [SPEC_SOURCE]: NEW_SPEC },
    sourceFiles: [{ file: 'src/report.mjs', content: 'export function formatCost(cost) { return String(cost); }\n' }],
    testFiles: [{ file: 'test/report.test.mjs', content: "import { test } from 'node:test';\ntest('old', () => {});\n" }],
    now: () => '2026-01-01T00:00:00.000Z',
  });

  assert.equal(packet.sourceFiles[0].file, 'src/report.mjs');
  assert.match(packet.sourceFiles[0].content, /formatCost/);
  assert.deepEqual(packet.testFiles[0].titles, ['old']);
  assert.equal(packet.representativeFixture?.amount, 0);
  assert.equal(packet.representativeFixture?.currency, 'value');
  const ids = packet.acceptanceCriteria.map((c) => c.id);
  assert.deepEqual(ids, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']);
  assert.ok(packet.acceptanceCriteria.find((c) => c.id === 'A2')?.required);
});

test('renderPacket includes drift, source, tests, and criteria', () => {
  const packet = buildPacket({
    repo: '/tmp/demo',
    testCommand: 'npm test',
    impacts: [impact()],
    contracts: [],
    bodies: { [SPEC_SOURCE]: NEW_SPEC },
    sourceFiles: [{ file: 'src/report.mjs', content: 'const x = 1;\n' }],
    testFiles: [{ file: 'test/report.test.mjs', content: "test('keeps old shape', () => {});\n" }],
  });
  const md = renderPacket(packet);
  assert.match(md, /Inifore Fix Packet/);
  assert.match(md, /assets\[0\]\.purchase_cost/);
  assert.match(md, /src\/report\.mjs/);
  assert.match(md, /keeps old shape/);
  assert.match(md, /\[A2\]/);
  assert.match(md, /Representative new-shape fixture/);
});

test('extractTestTitles finds test and it titles', () => {
  const titles = extractTestTitles(`
    test('alpha', () => {});
    it("beta", () => {});
    test(\`gamma\`, () => {});
  `);
  assert.deepEqual(titles, ['alpha', 'beta', 'gamma']);
});
