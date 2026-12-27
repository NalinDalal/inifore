import Stripe from 'stripe';
import axios from 'axios';

const stripe = new Stripe(process.env.STRIPE_API_KEY as string);

export async function charge() {
  return stripe.charges.create({ amount: 100, currency: 'usd', source: 'tok_visa' });
}

export async function listUsers() {
  return axios.get('https://api.github.com/users/octocat');
}

export async function partner(path: string) {
  return fetch(process.env.PARTNER_BASE_URL + '/widgets');
}

export async function dynamic(url: string) {
  return fetch(url);
}
