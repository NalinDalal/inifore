import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DriftEvent } from '../src/observer/types.ts';
import type { Contract, FieldExpectation } from '../src/contract/types.ts';
import { fieldTail, matchImpacts } from '../src/contract/match.ts';

function field(path: string, type = 'string'): FieldExpectation {
  return { path, type, line: 10 };
}

function contract(fields: FieldExpectation[], provider: string | null): Contract {
  return {
    file: 'src/pay.ts',
    line: 42,
    source: 'property-access',
    provider,
    target: 'https://api.stripe.com/v1/customers',
    snippet: 'const data = await res.json();',
    fields,
  };
}

function event(overrides: Partial<DriftEvent>): DriftEvent {
  return {
    source: 'Stripe:spec',
    kind: 'breaking',
    category: 'schema',
    path: 'GET /customers 200.email',
    before: 'string',
    after: 'null',
    detail: 'type changed',
    ...overrides,
  };
}

test('fieldTail extracts the field from every event path shape', () => {
  assert.equal(fieldTail('GET /pets 200[].status'), 'status');
  assert.equal(fieldTail('POST /store/order query.force'), 'force');
  assert.equal(fieldTail('GET /customers 200.email'), 'email');
  assert.equal(fieldTail('GET /pet/{petId}'), null);
  assert.equal(fieldTail('GET /pets 200'), null);
});

test('matchImpacts: exact and suffix field matches bind', () => {
  const contracts = [
    contract([field('email')], 'Stripe'),
    contract([field('user.email')], 'Stripe'),
    contract([field('email')], 'Twilio'),
  ];

  const impacts = matchImpacts(contracts, [event({})]);

  assert.equal(impacts.length, 2);
  assert.deepEqual(
    impacts.map((impact) => impact.confidence),
    ['exact', 'field'],
  );
  assert.equal(impacts[0].contract.file, 'src/pay.ts');
  assert.equal(impacts[0].contract.line, 42);
});

test('matchImpacts: providers must agree when both sides know one', () => {
  const impacts = matchImpacts(
    [contract([field('email')], 'Twilio')],
    [event({ source: 'Stripe:spec' })],
  );
  assert.equal(impacts.length, 0);
});

test('matchImpacts: unknown provider on either side still binds', () => {
  const impacts = matchImpacts(
    [contract([field('email')], null)],
    [event({ source: 'https://spec.example.com/openapi.json' })],
  );
  assert.equal(impacts.length, 1);
});

test('matchImpacts: info events and unmatched fields are ignored', () => {
  const contracts = [contract([field('nickname')], 'Stripe')];

  assert.equal(matchImpacts(contracts, [event({ kind: 'info' })]).length, 0);
  assert.equal(matchImpacts(contracts, [event({})]).length, 0);
  assert.equal(
    matchImpacts(contracts, [event({ kind: 'warning', path: 'GET /x 200' })]).length,
    0,
  );
});
