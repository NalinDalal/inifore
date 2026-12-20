import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emptyBaseline,
  hashContent,
  parseBaseline,
  serializeBaseline,
  snapshotFor,
  storeSource,
} from '../src/observer/baseline.ts';
import type { Fetcher, SourceSnapshot, WatchSource } from '../src/observer/types.ts';
import { observe } from '../src/observer/observe.ts';

const SOURCE: WatchSource = { id: 'Stripe:spec', url: 'https://x/spec', kind: 'spec' };

function snapshot(body: string): SourceSnapshot {
  return {
    url: SOURCE.url,
    kind: 'spec',
    etag: null,
    hash: hashContent(body),
    body,
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
}

test('baseline: round trips through JSON', () => {
  const baseline = storeSource(emptyBaseline(), SOURCE.id, snapshot('{"a":1}'));
  const parsed = parseBaseline(serializeBaseline(baseline));

  assert.equal(parsed.version, 1);
  assert.ok(snapshotFor(parsed, SOURCE));
  assert.equal(snapshotFor(parsed, SOURCE)?.hash, hashContent('{"a":1}'));
});

test('baseline: snapshotFor matches a provider-keyed snapshot by URL and kind', () => {
  const baseline = storeSource(emptyBaseline(), SOURCE.id, snapshot('{"a":1}'));
  const urlKeyed: WatchSource = { id: SOURCE.url, url: SOURCE.url, kind: SOURCE.kind };
  assert.equal(snapshotFor(baseline, urlKeyed)?.hash, hashContent('{"a":1}'));
  assert.equal(snapshotFor(baseline, { ...urlKeyed, kind: 'changelog' }), null);
});

test('observe: URL-keyed source reuses an init provider-keyed baseline', async () => {
  const body = '{"paths":{}}';
  const baseline = storeSource(emptyBaseline(), SOURCE.id, snapshot(body));
  const urlKeyed: WatchSource = { id: SOURCE.url, url: SOURCE.url, kind: SOURCE.kind };
  const nextBody = JSON.stringify({
    paths: { '/v1/new': { get: { responses: { '200': { description: 'ok' } } } } },
  });
  const fetcher: Fetcher = async () => ({ status: 200, body: nextBody, etag: null });

  const result = await observe([urlKeyed], baseline, fetcher);
  assert.deepEqual(result.established, []);
  assert.deepEqual(result.changed, [urlKeyed.id]);
  assert.ok(result.events.length > 0);
});

test('baseline: corrupt input falls back to empty', () => {
  assert.deepEqual(parseBaseline('not json'), emptyBaseline());
  assert.deepEqual(parseBaseline(null), emptyBaseline());
  assert.deepEqual(parseBaseline('{"version":2}'), emptyBaseline());
});

test('baseline: storeSource does not mutate the input', () => {
  const first = storeSource(emptyBaseline(), 'a', snapshot('one'));
  const second = storeSource(first, 'b', snapshot('two'));

  assert.equal(Object.keys(first.sources).length, 1);
  assert.equal(Object.keys(second.sources).length, 2);
});

test('observe: first run establishes, second run reports drift', async () => {
  const bodies = new Map<string, string>([[SOURCE.url, '{"paths":{}}']]);
  const fetcher: Fetcher = async (url) => ({
    status: 200,
    body: bodies.get(url) ?? null,
    etag: null,
  });

  const first = await observe([SOURCE], emptyBaseline(), fetcher);
  assert.deepEqual(first.events, []);
  assert.deepEqual(first.established, [SOURCE.id]);

  bodies.set(SOURCE.url, JSON.stringify({
    paths: { '/v1/new': { get: { responses: { '200': { description: 'ok' } } } } },
  }));
  const second = await observe([SOURCE], first.next, fetcher);
  assert.equal(second.changed.length, 1);
  assert.ok(second.events.some((event) => event.detail === 'endpoint added'));
});

test('observe: unchanged body and 304 produce no events', async () => {
  const body = '{"paths":{}}';
  const etagFetcher: Fetcher = async () => ({ status: 304, body: null, etag: null });
  const baseline = storeSource(emptyBaseline(), SOURCE.id, snapshot(body));

  const result = await observe([SOURCE], baseline, etagFetcher);
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.unchanged, [SOURCE.id]);
});

test('observe: fetch failure is a warning, baseline untouched', async () => {
  const failing: Fetcher = async () => ({ status: 0, body: null, etag: null });
  const baseline = storeSource(emptyBaseline(), SOURCE.id, snapshot('{"paths":{}}'));

  const result = await observe([SOURCE], baseline, failing);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].kind, 'warning');
  assert.equal(result.next.sources[SOURCE.id]?.hash, hashContent('{"paths":{}}'));
});

test('observe: unexpected status is reported, nothing stored', async () => {
  const notFound: Fetcher = async () => ({ status: 404, body: null, etag: null });
  const result = await observe([SOURCE], emptyBaseline(), notFound);

  assert.equal(result.events[0].kind, 'warning');
  assert.match(result.events[0].after ?? '', /404/);
  assert.deepEqual(result.next.sources, {});
});
