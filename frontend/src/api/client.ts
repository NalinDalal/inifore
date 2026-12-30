import type { Health, MeResponse, LocalLoginResponse } from './types.ts';

/**
 * The single HTTP client for the Inifore web app.
 *
 * Every `fetch` in the frontend — JSON calls and the SSE stream — goes through
 * this module, so the backend base URL, session cookie, bearer key and CSRF
 * header are decided in exactly one place. The client owns no secrets beyond
 * the optional `dl_live_` key kept in memory for this page session.
 */

/** Failure of an API call: HTTP error, or the backend being unreachable. */
export class ApiError extends Error {
  /** HTTP status code; absent when the request never reached the backend. */
  readonly status?: number;
  /** True when the backend could not be reached at all. */
  readonly network?: boolean;

  constructor(message: string, options: { status?: number; network?: boolean } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.network = options.network;
  }
}

let apiBaseUrl = (new URLSearchParams(window.location.search).get('api') ?? '').replace(/\/+$/, '');
let apiKey = '';
let csrfToken = '';

/** Current backend base URL; empty string means "same origin as this page". */
export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

/** Point the client at another backend (cleared by an empty string). */
export function setApiBaseUrl(value: string): void {
  apiBaseUrl = value.replace(/\/+$/, '');
}

/** In-memory API key for this page session, or empty for cookie sign-in. */
export function getApiKey(): string {
  return apiKey;
}

/** Store (or clear, with an empty string) the in-memory API key. */
export function setApiKey(value: string): void {
  apiKey = value.trim();
}

/** Store the CSRF token of the current session for write requests. */
export function setCsrfToken(value: string): void {
  csrfToken = value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Options accepted by {@link api}. */
export interface ApiOptions {
  /** HTTP method; defaults to POST when a body is given, otherwise GET. */
  method?: string;
  /** JSON-serialised request body. */
  body?: unknown;
  /** Extra headers merged over the defaults. */
  headers?: Record<string, string>;
  /** Abort signal for the underlying request. */
  signal?: AbortSignal;
}

/**
 * Call a backend endpoint and return its JSON payload.
 *
 * @param path - Path on the backend, always versioned (`/api/v1/...`).
 * @param options - Method, body, headers and signal.
 * @throws {ApiError} With `status` for HTTP failures and `network` when the
 * backend is unreachable.
 */
export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  else if (csrfToken && !['GET', 'HEAD'].includes(method)) headers['X-CSRF-Token'] = csrfToken;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body,
      credentials: 'include',
      signal: options.signal,
    });
  } catch {
    throw new ApiError(`Cannot reach the Inifore backend at ${apiBaseUrl || window.location.origin}. Is it running?`, {
      network: true,
    });
  }
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = isRecord(data) && typeof data.error === 'string' ? data.error : `Request failed (${response.status})`;
    throw new ApiError(message, { status: response.status });
  }
  // The payload is JSON produced by our own backend; the caller declares its
  // shape with the type parameter.
  return data as T;
}

/**
 * Read backend health.
 *
 * @throws {ApiError} With the backend's error text, or `network` when it is
 * unreachable.
 */
export async function fetchHealth(): Promise<Health> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}/api/v1/healthz`, { credentials: 'include' });
  } catch {
    throw new ApiError(`Backend not reachable at ${apiBaseUrl || window.location.origin}`, { network: true });
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const data: unknown = await response.json();
      if (isRecord(data) && typeof data.error === 'string') detail = data.error;
    } catch {
      /* keep the status detail */
    }
    throw new ApiError(detail, { status: response.status });
  }
  return (await response.json()) as Health;
}

/**
 * Open the authenticated SSE stream (`/api/v1/events`).
 *
 * @param signal - Abort signal used to tear the stream down.
 */
export async function openEventStream(signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'text/event-stream' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  return fetch(`${apiBaseUrl}/api/v1/events`, { headers, credentials: 'include', signal });
}

/**
 * Start a local (single-user) session.
 *
 * @throws {ApiError} When the backend refuses the sign-in.
 */
export function localLogin(): Promise<LocalLoginResponse> {
  return api<LocalLoginResponse>('/api/v1/auth/local', { method: 'POST' });
}

/**
 * Read the current session.
 *
 * @throws {ApiError} With `status` 401 when there is no valid session.
 */
export function fetchMe(): Promise<MeResponse> {
  return api<MeResponse>('/api/v1/auth/me');
}

/**
 * End the current session. Failures are ignored by callers: the session may
 * already be gone.
 */
export function logout(): Promise<unknown> {
  return api('/api/v1/auth/logout', { method: 'POST', body: {} });
}
