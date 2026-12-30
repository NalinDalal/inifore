import { useSyncExternalStore } from 'react';

/**
 * Hash-based routing.
 *
 * The backend redirects to `/#/...` paths (OAuth next, install callback), so
 * the client keeps its routes in the hash: `#/`, `#/repos`, `#/changes/:id`.
 */

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Current route including any query string, without the leading `#`. */
export function getHashPath(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function onHashChange(): void {
  notify();
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', onHashChange);
}

/** Navigate by assigning the hash (adds a history entry). */
export function navigate(path: string): void {
  window.location.hash = `#${path}`;
}

/**
 * Navigate without adding a history entry, for redirects the old page load
 * would have performed with `history.replaceState`.
 *
 * @param path - Route including any query string, without the leading `#`.
 */
export function replaceHashPath(path: string): void {
  const base = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', `${base}#${path}`);
  notify();
}

/** The current hash route; re-renders the component on every navigation. */
export function useHashPath(): string {
  return useSyncExternalStore(subscribe, getHashPath, getHashPath);
}

/** The query string of the current hash route (after `?`). */
export function hashQuery(path: string): URLSearchParams {
  const index = path.indexOf('?');
  return new URLSearchParams(index >= 0 ? path.slice(index + 1) : '');
}
