import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureContracts, providerImports } from '../src/contract/capture.ts';
import { matchImpacts } from '../src/contract/match.ts';
import type { DriftEvent } from '../src/observer/types.ts';

function event(path: string, source = 'Stripe:spec'): DriftEvent {
  return { source, kind: 'breaking', category: 'schema', path, before: 'old', after: 'new', detail: 'changed' };
}

test('supported: direct nested property access binds to Stripe webhook field change', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "import Stripe from 'stripe';",
    "export async function handle(req){",
    "  const res = await fetch('https://api.stripe.com/v1/accounts');",
    "  const account = await res.json();",
    "  return account.requirements.errors;",
    "}",
  ]};
  const contracts = captureContracts(file, providerImports(file));
  const impacts = matchImpacts(contracts, [event('POST /webhooks/account.updated 200.data.object.requirements.errors')]);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0]?.contract.line, 4);
  assert.equal(impacts[0]?.field.path, 'requirements.errors');
});

test('supported: multiple webhook handlers in one file produce separate contracts', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const event = await req.json();",
    "  return event.data.object.requirements.errors;",
    "}",
    "export async function b(req){",
    "  const event = await req.json();",
    "  return event.data.object.requirements.currently_due;",
    "}",
  ]};
  const contracts = captureContracts(file, []);
  assert.equal(contracts.length, 2);
  const impacts = matchImpacts(contracts, [event('POST /webhooks/account.updated 200.data.object.requirements.errors', 'https://spec.example.com/spec.json')]);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0]?.field.path, 'data.object.requirements.errors');
});

test('supported: missing contract evidence means no impact (and no false claim of safety)', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const event = await req.json();",
    "  return event.data.object.id;",
    "}",
  ]};
  const impacts = matchImpacts(captureContracts(file, []), [event('POST /webhooks/account.updated 200.data.object.requirements.errors')]);
  assert.equal(impacts.length, 0); // no contract for changed field => no deterministic impact
});

test('supported: ambiguous provider (unknown on one side) still binds by field', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const event = await req.json();",
    "  return event.data.object.requirements.errors;",
    "}",
  ]};
  const impacts = matchImpacts(captureContracts(file, []), [event('POST /webhooks/account.updated 200.data.object.requirements.errors')]);
  assert.equal(impacts.length, 1);
});

test('known false-negative boundary: alias then nested access loses the changed field', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const res = await fetch('https://api.stripe.com/v1/accounts');",
    "  const account = await res.json();",
    "  const reqs = account.requirements;",
    "  return reqs.errors;", // access through alias — not tracked
    "}",
  ]};
  const contracts = captureContracts(file, []);
  // Capture sees only `requirements` (line 5), not `requirements.errors` via alias.
  assert.deepEqual(contracts[0]?.fields.map((f) => f.path), ['requirements']);
  const impacts = matchImpacts(contracts, [event('POST /x 200.requirements.errors')]);
  // FALSE NEGATIVE: changed field is actually used, but impact binding misses it.
  assert.equal(impacts.length, 0);
});

test('known false-negative boundary: destructure then nested access loses nested field', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const res = await fetch('https://api.stripe.com/v1/accounts');",
    "  const { requirements } = await res.json();",
    "  return requirements.errors;", // nested access after destructure — not tracked
    "}",
  ]};
  const contracts = captureContracts(file, []);
  assert.deepEqual(contracts[0]?.fields.map((f) => f.path), ['requirements']);
  const impacts = matchImpacts(contracts, [event('POST /x 200.requirements.errors')]);
  // FALSE NEGATIVE boundary.
  assert.equal(impacts.length, 0);
});

test('known false-negative boundary: indirect helper dataflow is missed', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "function readErrors(obj){ return obj.requirements.errors; }",
    "export async function a(req){",
    "  const res = await fetch('https://api.stripe.com/v1/accounts');",
    "  const account = await res.json();",
    "  return readErrors(account);",
    "}",
  ]};
  const contracts = captureContracts(file, []);
  // No contract captured for the helper access.
  assert.equal(contracts.length, 0);
  const impacts = matchImpacts(contracts, [event('POST /x 200.requirements.errors')]);
  assert.equal(impacts.length, 0);
});

test('known false-negative boundary: dynamic bracket access is missed', () => {
  const file = { path: 'src/webhook.ts', lines: [
    "export async function a(req){",
    "  const res = await fetch('https://api.stripe.com/v1/accounts');",
    "  const account = await res.json();",
    "  const key = 'requirements';",
    "  return account[key].errors;",
    "}",
  ]};
  const contracts = captureContracts(file, []);
  assert.equal(contracts.length, 0);
  assert.equal(matchImpacts(contracts, [event('POST /x 200.requirements.errors')]).length, 0);
});
