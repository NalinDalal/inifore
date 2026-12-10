import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditContracts } from '../src/agent/audit.ts';
import type { Contract } from '../src/contract/types.ts';

const NEW_SPEC = JSON.stringify({
  paths: {
    '/assets': {
      get: {
        responses: {
          '200': {
            content: { 'application/json': { schema: {
              type: 'object',
              properties: { assets: { type: 'array', items: { type: 'object', properties: {
                asset_tag: { type: 'string' },
                purchase_cost: { type: 'object', properties: { amount: { type: 'number' }, currency: { type: 'string' } } },
              } } } },
            } } },
          },
        },
      },
    },
  },
});

function contract(fields: string[]): Contract {
  return {
    file: 'src/report.mjs',
    line: 15,
    source: 'property-access',
    provider: 'Zendesk',
    target: 'https://acme.zendesk.com/api/v2/it_asset_management/assets',
    snippet: 'const data = await res.json();',
    fields: fields.map((path, i) => ({ path, type: 'unknown', line: 15 + i })),
  };
}

test('audit flags terminal read when spec now types field as object', () => {
  const report = auditContracts([contract(['assets[0].asset_tag', 'assets[0].purchase_cost'])], { 'Zendesk:spec': NEW_SPEC });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].field, 'assets[0].purchase_cost');
  assert.equal(report.findings[0].confidence, 'likely');
});

test('audit does not flag when child field is read (already migrated)', () => {
  const report = auditContracts([contract(['assets[0].purchase_cost', 'assets[0].purchase_cost.amount'])], { 'Zendesk:spec': NEW_SPEC });
  assert.equal(report.findings.length, 0);
});

test('audit flags missing field as uncertain', () => {
  const report = auditContracts([contract(['assets[0].legacy_cost'])], { 'Zendesk:spec': NEW_SPEC });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].confidence, 'uncertain');
});
