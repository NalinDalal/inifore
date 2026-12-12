import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ingest, ingestManual } from '../src/observer/ingest.ts';
import { emptyIngestState } from '../src/observer/evidence.ts';
import type { Fetcher, WatchSource } from '../src/observer/types.ts';

interface RegistrySource extends WatchSource {
  provider: string;
}

test('ingest: stores timestamped snapshot and emits normalized change event on spec drift', async () => {
  const source: RegistrySource = {
    id: 'Stripe:spec:openapi',
    provider: 'Stripe',
    kind: 'spec',
    url: 'https://example.test/stripe.json',
  };
  const bodies = [JSON.stringify({
    paths: { '/v1/charges': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' } } } } } } } } } }
  }), JSON.stringify({
    paths: { '/v1/charges': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'number' } } } } } } } } } }
  })];
  let i = 0;
  const fetcher: Fetcher = async () => ({ status: 200, body: bodies[Math.min(i++, bodies.length - 1)], etag: null });

  const first = await ingest([source], emptyIngestState(), fetcher, () => '2026-01-01T00:00:00.000Z');
  assert.equal(first[0].events.length, 0);
  assert.equal(first[0].snapshotsStored, 1);
  const snap = first[0].next.snapshots[0];
  assert.equal(snap.provider, 'Stripe');
  assert.equal(snap.signal, 'spec');
  assert.equal(snap.fetchedAt, '2026-01-01T00:00:00.000Z');

  const second = await ingest([source], first[0].next, fetcher, () => '2026-01-02T00:00:00.000Z');
  assert.equal(second[0].events.length, 1);
  const event = second[0].events[0];
  assert.equal(event.provider, 'Stripe');
  assert.equal(event.signal, 'spec');
  assert.ok(event.before);
  assert.equal(event.after.fetchedAt, '2026-01-02T00:00:00.000Z');
  assert.ok(event.drift.some((d) => d.kind === 'breaking'));
  assert.deepEqual(event.citations, [source.url]);
});

test('ingest: dedupes identical content', async () => {
  const source: RegistrySource = { id: 'Stripe:changelog:changelog', provider: 'Stripe', kind: 'changelog', url: 'https://example.test/changelog' };
  const fetcher: Fetcher = async () => ({ status: 200, body: 'same', etag: 'e1' });
  const first = await ingest([source], emptyIngestState(), fetcher, () => '2026-01-01T00:00:00.000Z');
  const second = await ingest([source], first[0].next, fetcher, () => '2026-01-02T00:00:00.000Z');
  assert.equal(second[0].events.length, 0);
  assert.equal(second[0].snapshotsStored, 0);
  assert.equal(second[0].unchanged.length, 1);
  assert.equal(second[0].next.snapshots.length, 1);
});

test('ingestManual: records runtime evidence and emits event on change', () => {
  const first = ingestManual(emptyIngestState(), {
    provider: 'Stripe',
    sourceId: 'Stripe:runtime:/v1/charges',
    url: 'https://api.stripe.com/v1/charges',
    kind: 'docs',
    signal: 'runtime',
    body: '{"id":"ch_1","amount":100}',
    fetchedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(first.event, null);
  assert.equal(first.snapshot.signal, 'runtime');

  const second = ingestManual(first.state, {
    provider: 'Stripe',
    sourceId: 'Stripe:runtime:/v1/charges',
    url: 'https://api.stripe.com/v1/charges',
    kind: 'docs',
    signal: 'runtime',
    body: '{"id":"ch_1","amount":{"value":100,"currency":"usd"}}',
    fetchedAt: '2026-01-02T00:00:00.000Z',
  });
  assert.ok(second.event);
  assert.equal(second.event?.signal, 'runtime');
  assert.equal(second.event?.before?.hash, first.snapshot.hash);
  assert.equal(second.event?.after.hash, second.snapshot.hash);
});
