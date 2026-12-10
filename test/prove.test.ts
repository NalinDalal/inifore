import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DriftEvent } from '../src/observer/types.ts';
import type { Contract, FieldExpectation, Impact } from '../src/contract/types.ts';
import { checkConformance, evaluateProof } from '../src/agent/prove.ts';
import type { ConformanceViolation } from '../src/agent/prove.ts';

const SPEC_SOURCE = 'http://127.0.0.1:8899/spec.json';

/** assets[].purchase_cost is {amount, currency}; asset_tag is a string. */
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
                          asset_tag: { type: 'string' },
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

function schemaEvent(path: string, after: string | null = 'object'): DriftEvent {
  return {
    source: SPEC_SOURCE,
    kind: 'breaking',
    category: 'schema',
    path,
    before: 'number',
    after,
    detail: after === null ? 'response property removed' : 'type changed',
  };
}

function impact(event: DriftEvent, fieldPath: string, line = 15): Impact {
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

/** A contract captured from the fixed code at `paths`. */
function current(...paths: string[]): Contract[] {
  return [{
    file: 'src/report.mjs',
    line: 17,
    source: 'property-access',
    provider: 'Zendesk',
    target: 'https://acme.zendesk.com/api/v2/it_asset_management/assets',
    snippet: 'const data = await res.json();',
    fields: paths.map((path, index) => ({
      path,
      type: 'unknown',
      line: 18 + index,
    })),
  }];
}

const bodies = { [SPEC_SOURCE]: NEW_SPEC };

test('checkConformance passes when the read still exists in the new spec', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost'), 'assets[0].purchase_cost'),
  ];

  assert.deepEqual(checkConformance(impacts, current('assets[0].purchase_cost'), bodies), []);
});

test('checkConformance flags a read the new spec no longer has', () => {
  const impacts = [
    impact(
      schemaEvent('GET /assets 200.assets[].legacy_cost', null),
      'assets[0].legacy_cost',
    ),
  ];

  const violations = checkConformance(
    impacts,
    current('assets[0].asset_tag', 'assets[0].legacy_cost'),
    bodies,
  );

  assert.equal(violations.length, 1);
  assert.equal(violations[0].reason, 'removed');
  assert.equal(violations[0].line, 19);
  assert.match(violations[0].detail, /absent from the new spec/);
});

test('checkConformance flags a child field the new spec does not have', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost'), 'assets[0].purchase_cost'),
  ];

  const violations = checkConformance(
    impacts,
    current('assets[0].purchase_cost.notes'),
    bodies,
  );

  assert.equal(violations.length, 1);
  assert.equal(violations[0].reason, 'not-in-spec');
  assert.equal(violations[0].reads, 'assets[0].purchase_cost.notes');
});

test('checkConformance accepts a child field that the new spec documents', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].purchase_cost'), 'assets[0].purchase_cost'),
  ];

  const violations = checkConformance(
    impacts,
    current('assets[0].purchase_cost', 'assets[0].purchase_cost.amount'),
    bodies,
  );

  assert.deepEqual(violations, []);
});

test('checkConformance ignores events that are not schema changes', () => {
  const changelog: DriftEvent = {
    source: 'Zendesk:changelog',
    kind: 'breaking',
    category: 'changelog',
    path: 'Zendesk:changelog',
    before: null,
    after: 'purchase_cost removed',
    detail: 'this entry names a removal or sunset',
  };
  const impacts = [impact(changelog, 'assets[0].gone_forever')];

  assert.deepEqual(checkConformance(impacts, current('assets[0].gone_forever'), bodies), []);
});

test('checkConformance reports one violation per read site', () => {
  const impacts = [
    impact(schemaEvent('GET /assets 200.assets[].legacy_cost', null), 'assets[0].legacy_cost'),
    impact(schemaEvent('POST /assets 200.assets[].legacy_cost', null), 'assets[0].legacy_cost'),
  ];

  const violations = checkConformance(impacts, current('assets[0].legacy_cost'), bodies);

  assert.equal(violations.length, 1);
});

test('evaluateProof passes only when all three gates hold', () => {
  const report = evaluateProof({
    base: '67937ba',
    redExit: 1,
    greenExit: 0,
    violations: [],
  });

  assert.equal(report.proven, true);
  assert.deepEqual(report.gates.map((gate) => gate.name), ['red', 'green', 'conformance']);
  assert.ok(report.gates.every((gate) => gate.passed));
});

test('evaluateProof fails red when the base revision passes the tests', () => {
  const report = evaluateProof({ base: 'abc', redExit: 0, greenExit: 0, violations: [] });

  assert.equal(report.proven, false);
  assert.equal(report.gates[0].passed, false);
  assert.match(report.gates[0].detail, /does not change test outcomes/);
});

test('evaluateProof fails red when the base revision cannot be tested', () => {
  const report = evaluateProof({ base: 'abc', redExit: null, greenExit: 0, violations: [] });

  assert.equal(report.proven, false);
  assert.equal(report.gates[0].passed, false);
});

test('evaluateProof fails green when the fixed code still fails', () => {
  const report = evaluateProof({ base: 'abc', redExit: 1, greenExit: 1, violations: [] });

  assert.equal(report.proven, false);
  assert.equal(report.gates[1].passed, false);
  assert.match(report.gates[1].detail, /failed \(exit 1\)/);
});

test('evaluateProof fails conformance when a violation remains', () => {
  const violation: ConformanceViolation = {
    file: 'src/report.mjs',
    line: 18,
    reads: 'assets[0].purchase_cost.notes',
    eventPath: 'GET /assets 200.assets[].purchase_cost',
    reason: 'not-in-spec',
    detail: 'code reads .assets[0].purchase_cost.notes, not present in the new spec',
  };

  const report = evaluateProof({ base: 'abc', redExit: 1, greenExit: 0, violations: [violation] });

  assert.equal(report.proven, false);
  assert.equal(report.gates[2].passed, false);
  assert.match(report.gates[2].detail, /src\/report\.mjs:18/);
});
