import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchUrl, metaFor } from '../src/providers.ts';

test('metaFor fills rule-only providers from the package table', () => {
  const stripe = metaFor('Stripe');
  assert.ok(stripe);
  assert.match(stripe.changelog, /^https:\/\//);
  assert.match(stripe.spec ?? '', /openapi/);

  const github = metaFor('GitHub');
  assert.ok(github);
  assert.match(github.changelog, /^https:\/\//);
});

test('metaFor keeps URLs that live on the rule itself', () => {
  const zendesk = metaFor('Zendesk');
  assert.ok(zendesk);
  assert.equal(zendesk.changelog, 'https://developer.zendesk.com/api-reference/changelog/changelog');
  assert.equal(zendesk.spec, null);
});

test('metaFor returns null for unknown names', () => {
  assert.equal(metaFor('Nobody'), null);
});

test('matchUrl attributes zendesk subdomains by host', () => {
  const meta = matchUrl('https://acme.zendesk.com/api/v2/it_asset_management/assets');
  assert.equal(meta?.name, 'Zendesk');
});
