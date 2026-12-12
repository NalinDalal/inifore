const STRIPE_URL = 'https://api.stripe.com/v1/invoices';

/** Formats an invoice amount for the billing report. */
export function formatAmount(amountPaid) {
  if (typeof amountPaid !== 'number') return String(amountPaid);
  return `$${(amountPaid / 100).toFixed(2)}`;
}

export async function firstInvoiceLine(fetchImpl = fetch) {
  const res = await fetchImpl(STRIPE_URL);
  const data = await res.json();
  return `${data.data[0].id}: ${formatAmount(data.data[0].amount_paid)}`;
}
