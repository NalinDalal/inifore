import { useEffect, useRef, useState } from 'react';
import { handleLoadError } from '../state/store.ts';

/** Result of a page load. */
export interface AsyncState<T> {
  /** Loaded payload, or null while the first load is in flight. */
  data: T | null;
  /** Failure of the most recent load, if any. */
  error: Error | null;
  /** True while a load is running and no data is available yet. */
  loading: boolean;
}

/**
 * Load page data whenever `deps` change (route, app tick, filters).
 *
 * Errors are surfaced to the page and, when they mean "signed out" or
 * "backend down", are also applied to the global state so the shell reacts.
 * Stale responses are discarded when a newer load starts or the component
 * unmounts.
 *
 * @param load - Performs the request.
 * @param deps - Values that should trigger a reload.
 */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ data: null, error: null, loading: true });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let cancelled = false;
    setState((previous) => ({ data: previous.data, error: null, loading: previous.data === null }));
    loadRef.current().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (cancelled) return;
        handleLoadError(error);
        setState((previous) => ({
          data: previous.data,
          error: error instanceof Error ? error : new Error(String(error)),
          loading: false,
        }));
      },
    );
    return () => {
      cancelled = true;
    };
    // `load` is read from a ref so only the caller's dependencies matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}
