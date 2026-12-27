import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAccount, handleAccountUpdated } from '../src/webhook.mjs';

test('active account with no errors', () => {
  const event = { data: { object: { id: 'acct_1', requirements: { errors: [], currently_due: [], eventually_due: ['business_profile.url'] } } } };
  assert.equal(classifyAccount(event).status, 'active');
});

test('currently due error blocks account', () => {
  const event = { data: { object: { id: 'acct_2', requirements: { errors: [{ requirement: 'business_profile.name', code: 'missing' }], currently_due: ['business_profile.name'], eventually_due: [] } } } };
  assert.equal(classifyAccount(event).status, 'blocked');
});

test('handleAccountUpdated reports account id', () => {
  const event = { data: { object: { id: 'acct_3', requirements: { errors: [], eventually_due: [] } } } };
  assert.equal(handleAccountUpdated(event).accountId, 'acct_3');
});
