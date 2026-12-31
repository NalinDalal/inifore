import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRepoConfig } from '../be/src/backend/repoSources.ts';

test('reads sources a repository declares for itself', () => {
  const sources = parseRepoConfig(JSON.stringify({
    sources: [
      { provider: 'GitHub', kind: 'spec', label: 'rate limit endpoint', url: 'https://api.example.test/contract.json' },
      { provider: 'Stripe', url: 'https://api.example.test/stripe.json' },
    ],
  }));
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], {
    provider: 'GitHub',
    kind: 'spec',
    label: 'rate limit endpoint',
    url: 'https://api.example.test/contract.json',
  });
  assert.equal(sources[1].kind, 'spec', 'kind defaults to a machine-readable spec');
});

test('drops entries that would produce an empty baseline', () => {
  const sources = parseRepoConfig(JSON.stringify({
    sources: [
      { provider: 'GitHub', url: 'not a url' },
      { provider: '', url: 'https://api.example.test/x.json' },
      { url: 'https://api.example.test/no-provider.json' },
      { provider: 'GitHub', kind: 'bogus', url: 'https://api.example.test/y.json' },
      { provider: 'GitHub', url: 'https://api.example.test/y.json' },
    ],
  }));
  assert.equal(sources.length, 1, 'invalid and duplicate entries are dropped, unknown kinds fall back to spec');
  assert.equal(sources[0].kind, 'spec');
});

test('an unreadable or hostile file is simply no config', () => {
  assert.deepEqual(parseRepoConfig('not json'), []);
  assert.deepEqual(parseRepoConfig('[]'), []);
  assert.deepEqual(parseRepoConfig('null'), []);
  assert.deepEqual(parseRepoConfig('{"sources":"nope"}'), []);
});
