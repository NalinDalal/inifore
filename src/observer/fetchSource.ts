import type { FetchResult, Fetcher } from './types.ts';

const TIMEOUT_MS = 15_000;

/**
 * Conditional GET with a timeout. A 304 means the provider served the
 * same bytes, so the observer can skip diffing entirely.
 */
export const httpFetcher: Fetcher = async (url, etag) => {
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
