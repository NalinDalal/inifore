import { useSyncExternalStore } from 'react';
import {
  fetchHealth,
  fetchMe,
  getApiKey,
  getApiBaseUrl,
  localLogin,
  logout,
  setApiKey,
  setApiBaseUrl,
  setCsrfToken,
  ApiError,
} from '../api/client.ts';
import type { Health, User } from '../api/types.ts';

/** Tone of the transient toast message. */
export type FlashTone = 'ok' | 'danger' | 'info';

/** A one-shot toast shown in the bottom-right corner. */
export interface Flash {
  id: number;
  message: string;
  tone: FlashTone;
}

/** Everything the chrome (rail, connection panel, routing) needs to know. */
export interface AppState {
  /** Last successful health payload; null means the backend is down. */
  health: Health | null;
  /** Human-readable reason the backend is considered unreachable. */
  backendError: string | null;
  /** True once a session or API key has been accepted. */
  authenticated: boolean;
  /**
   * True once the first boot has resolved the session (or the backend was
   * found unreachable). Routing must not redirect before this: a deep link
   * like `#/repos` has to survive the load, not bounce through `/login`.
   */
  authReady: boolean;
  /** Signed-in account, when there is one. */
  user: User | null;
  /** Backend base URL; empty string means same-origin. */
  apiBaseUrl: string;
  /** In-memory API key for this page session. */
  apiKey: string;
  /** Current toast, if any. */
  flash: Flash | null;
  /** Incremented to refetch page data (job events, completed actions). */
  tick: number;
}

const initialState: AppState = {
  health: null,
  backendError: null,
  authenticated: false,
  authReady: false,
  user: null,
  apiBaseUrl: getApiBaseUrl(),
  apiKey: getApiKey(),
  flash: null,
  tick: 0,
};

let state: AppState = initialState;
const listeners = new Set<() => void>();
let flashSeq = 0;
let bumpTimer: ReturnType<typeof setTimeout> | undefined;

function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getState(): AppState {
  return state;
}

/** Subscribe a component to the whole app state. */
export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

/** Re-read health and session from the backend (used at boot and after auth). */
export async function boot(): Promise<void> {
  try {
    const health = await fetchHealth();
    setState({ health, backendError: null });
    await refreshAuth();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setState({ health: null, backendError: message, authenticated: false, user: null });
  } finally {
    // The session is settled now; routing may redirect, and deep links are
    // either honoured (signed in) or sent to /login (signed out).
    setState({ authReady: true });
  }
}

async function refreshAuth(): Promise<void> {
  if (!state.health) {
    setState({ authenticated: false, user: null });
    return;
  }
  try {
    const me = await fetchMe();
    setCsrfToken(me.csrfToken ?? '');
    setState({ authenticated: true, user: me.user });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.network)) {
      setCsrfToken('');
      setState({ authenticated: false, user: null });
    }
    // Any other failure keeps the previous state: a transient error must not
    // sign the operator out.
  }
}

/** Show a toast; it disappears after 6.5 seconds. */
export function showFlash(message: string, tone: FlashTone = 'ok'): void {
  flashSeq += 1;
  setState({ flash: { id: flashSeq, message, tone } });
}

/** Hide the current toast (called after its timeout). */
export function clearFlash(id: number): void {
  if (state.flash?.id === id) setState({ flash: null });
}

/** Refetch page data now. */
export function bump(): void {
  setState({ tick: state.tick + 1 });
}

/** Refetch page data shortly (250ms), coalescing bursts of job events. */
export function bumpSoon(): void {
  if (bumpTimer !== undefined) return;
  bumpTimer = setTimeout(() => {
    bumpTimer = undefined;
    bump();
  }, 250);
}

/** The backend stopped answering: drop the session chrome to the error page. */
export function markBackendDown(message: string): void {
  setState({ health: null, backendError: message });
}

/** The backend rejected our credentials. */
export function markSignedOut(): void {
  setCsrfToken('');
  setState({ authenticated: false, user: null });
}

/** Change the backend base URL used by the API client. */
export function updateApiBaseUrl(value: string): void {
  setApiBaseUrl(value);
  setState({ apiBaseUrl: getApiBaseUrl() });
}

/**
 * Sign in locally and refresh session state.
 *
 * @throws {ApiError} When the backend refuses the sign-in.
 */
export async function doLocalLogin(): Promise<void> {
  const result = await localLogin();
  setCsrfToken('');
  setState({ authenticated: true, user: result.user });
  await boot();
}

/** Connect with the given API key (empty string = cookie session only). */
export async function doConnect(key: string): Promise<void> {
  const hadKey = Boolean(key.trim());
  setApiKey(key);
  setState({ apiKey: getApiKey() });
  await boot();
  if (hadKey && !state.authenticated) showFlash('That API key was not accepted.', 'danger');
  else if (!state.health) showFlash('Could not reach the backend. Check the URL and try again.', 'danger');
  else if (hadKey) showFlash('Connected with API key.', 'ok');
  else showFlash('Connected.', 'ok');
}

/** Sign out: clear the key, end the session, and return to the sign-in screen. */
export async function doSignOut(): Promise<void> {
  setApiKey('');
  try {
    await logout();
  } catch {
    /* the session may already be gone */
  }
  markSignedOut();
  if (window.location.hash && window.location.hash !== '#/') window.location.hash = '#/login';
  await boot();
}

/**
 * Handle an error raised while loading a page: sign out on 401, drop to the
 * backend-error screen when the network failed.
 */
export function handleLoadError(error: unknown): void {
  if (error instanceof ApiError) {
    if (error.status === 401) markSignedOut();
    else if (error.network) markBackendDown(error.message);
  }
}
