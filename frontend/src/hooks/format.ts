/** Pure formatting helpers shared by pages and components (no React). */

/** Wait for the given number of milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Relative time for activity lists.
 *
 * @param iso - ISO timestamp, or null/undefined for "never".
 */
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (Number.isNaN(seconds)) return String(iso).slice(0, 10);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

/**
 * Human auto-sync interval.
 *
 * @param ms - Interval in milliseconds; 0 or less means "off".
 */
export function formatInterval(ms: number): string {
  const value = Number(ms) || 0;
  if (value <= 0) return 'Off (manual Sync only)';
  if (value < 60000) return `Every ${Math.max(1, Math.round(value / 1000))} seconds`;
  const minutes = Math.round(value / 60000);
  if (minutes < 60) return `Every ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `Every ${hours} hour${hours === 1 ? '' : 's'}`;
}

/**
 * Strip markup out of provider-supplied text and truncate it for display.
 *
 * @param value - Raw text, possibly containing HTML from a changelog.
 * @param max - Maximum length before an ellipsis (default 110).
 */
export function cleanText(value: string | null | undefined, max = 110): string {
  if (!value) return '';
  const text = String(value)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
