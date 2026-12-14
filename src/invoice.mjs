/**
 * Formats an amount for display. Accepts a cents number, or an object
 * ({ amount, currency }) as returned by some payment APIs.
 * Minimal implementation: the only specified case is the object form.
 */
export function formatAmount(value) {
  if (value && typeof value === 'object' && typeof value.amount === 'number') {
    const cents = value.amount;
    const dollars = (cents / 100).toFixed(2);
    return `$${dollars}`;
  }
  if (typeof value === 'number') return `$${(value / 100).toFixed(2)}`;
  return String(value ?? '');
}
