// Stripe SDK reference (installed via package.json): require('stripe')
// Stripe account.updated snapshot webhook consumer.
const STRIPE_API = 'https://api.stripe.com/v1/accounts';

/**
 * Classifies an account from an `account.updated` event payload.
 * Historical assumption (previous Stripe API version): requirements.errors
 * only contains currently_due / past_due errors, so any error means blocked.
 * NOTE: eventual-due errors must never be silently discarded — they are
 * returned to the caller even when the account is not currently blocked.
 */
export function classifyAccount(event) {
  const account = event.data.object;
  return {
    accountId: account.id,
    status: (account.requirements?.errors ?? []).length > 0 ? 'blocked' : 'active',
    errors: account.requirements?.errors ?? [],
    eventuallyDue: account.requirements?.eventually_due ?? [],
  };
}

export function handleAccountUpdated(event) {
  return classifyAccount(event);
}
