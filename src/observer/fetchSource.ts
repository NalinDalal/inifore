import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Fetcher } from './types.ts';

const TIMEOUT_MS = 15_000;

/**
 * Conditional GET with a timeout. A 304 means the provider served the
 * same bytes, so the observer can skip diffing entirely.
 *
 * Also supports file:// URLs (local specs declared/discovered in a repo).
 */
export const httpFetcher: Fetcher = async (url, etag) => {
  if (url.startsWith('file://')) {
    try {
      const body = await readFile(fileURLToPath(url), 'utf8');
      // No etag/304 for local files; the content hash in ingest handles dedupe.
      return { status: 200, body, etag: null };
    } catch {
      return { status: 0, body: null, etag: null };
    }
  }

  const headers: Record<string, string> = { 'user-agent': 'inifore-observer/0.0.1' };
  if (etag) headers['if-none-match'] = etag;

  try {
    const response = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 304) {
      return { status: 304, body: null, etag: etag ?? null };
    }
    if (!response.ok) {
      return { status: response.status, body: null, etag: null };
    }
    return {
      status: response.status,
      body: await response.text(),
      etag: response.headers.get('etag'),
    };
  } catch {
    return { status: 0, body: null, etag: null };
  }
};
