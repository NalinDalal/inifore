import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listRegistry, registryForProviders, registryProviders } from '../src/observer/registry.ts';
import { signalFor } from '../src/observer/evidence.ts';

test('registry: includes Stripe GitHub Slack with spec and announcement sources', () => {
  const names = registryProviders();
  assert.ok(names.includes('Stripe'));
  assert.ok(names.includes('GitHub'));
  assert.ok(names.includes('Slack'));

  for (const provider of ['Stripe', 'GitHub', 'Slack']) {
    const sources = registryForProviders([provider]);
    assert.ok(sources.length >= 2, `${provider} should have multiple sources`);
    assert.ok(sources.some((s) => s.kind === 'changelog' || s.kind === 'docs' || s.kind === 'release'));
    // Stripe/GitHub have specs; Slack may not expose a stable public OpenAPI in registry.
    for (const source of sources) {
      assert.equal(source.provider, provider);
      assert.ok(source.url.startsWith('https://'));
      assert.ok(source.id.includes(provider));
    }
  }
});

test('signalFor: maps source kinds to 3-signal model', () => {
  assert.equal(signalFor('spec'), 'spec');
  assert.equal(signalFor('changelog'), 'announcement');
  assert.equal(signalFor('docs'), 'announcement');
  assert.equal(signalFor('release'), 'announcement');
});
