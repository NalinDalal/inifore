import { ApiError } from '../api/client.ts';

/**
 * Shared UI helpers.
 *
 * The visual language lives in `AppUi.tsx`, `StatusChip.tsx`, and
 * `TechSurfaces.tsx`. This file keeps the error and empty-state helpers that
 * several pages share.
 */

/** Render an error the way the page-level handler did: either as a page error
 * or as a toast, depending on the caller. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A one-shot toast message. */
export { showFlash } from '../state/store.ts';
