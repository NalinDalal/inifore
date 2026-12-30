import type { WatchSource } from './types.ts';

export interface RegistrySource extends WatchSource {
  provider: string;
  label: string;
}

export interface ProviderRegistryEntry {
  name: string;
  sources: RegistrySource[];
}

function src(provider: string, kind: RegistrySource['kind'], label: string, url: string): RegistrySource {
  return { id: `${provider}:${kind}:${label}`, provider, kind, label, url };
}

const REGISTRY: ProviderRegistryEntry[] = [
  {
    name: 'Stripe',
    sources: [
      src('Stripe', 'changelog', 'changelog', 'https://stripe.com/docs/changelog'),
      src('Stripe', 'spec', 'openapi', 'https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.json'),
      src('Stripe', 'docs', 'upgrades', 'https://docs.stripe.com/upgrades'),
      src('Stripe', 'release', 'stripe-node-releases', 'https://api.github.com/repos/stripe/stripe-node/releases?per_page=10'),
    ],
  },
  {
    name: 'GitHub',
    sources: [
      src('GitHub', 'changelog', 'changelog', 'https://github.blog/changelog/'),
      src('GitHub', 'spec', 'rest-openapi', 'https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json'),
      src('GitHub', 'docs', 'rest-docs', 'https://docs.github.com/en/rest?apiVersion=2022-11-28'),
      src('GitHub', 'release', 'octokit-releases', 'https://api.github.com/repos/octokit/octokit.js/releases?per_page=10'),
    ],
  },
  {
    name: 'Slack',
    sources: [
      src('Slack', 'changelog', 'changelog', 'https://api.slack.com/changelog'),
      src('Slack', 'docs', 'docs', 'https://api.slack.com/docs'),
      src('Slack', 'release', 'node-slack-sdk-releases', 'https://api.github.com/repos/slackapi/node-slack-sdk/releases?per_page=10'),
    ],
  },
  {
    name: 'OpenAI',
    sources: [
      src('OpenAI', 'changelog', 'changelog', 'https://platform.openai.com/docs/changelog'),
      src('OpenAI', 'docs', 'api-reference', 'https://platform.openai.com/docs/api-reference'),
      src('OpenAI', 'release', 'openai-node-releases', 'https://api.github.com/repos/openai/openai-node/releases?per_page=10'),
    ],
  },
  {
    name: 'Anthropic',
    sources: [
      src('Anthropic', 'changelog', 'release-notes', 'https://docs.anthropic.com/en/release-notes/api'),
      src('Anthropic', 'docs', 'api-docs', 'https://docs.anthropic.com/en/api/getting-started'),
      src('Anthropic', 'release', 'anthropic-sdk-releases', 'https://api.github.com/repos/anthropics/anthropic-sdk-typescript/releases?per_page=10'),
    ],
  },
  {
    name: 'Twilio',
    sources: [
      src('Twilio', 'changelog', 'changelog', 'https://www.twilio.com/en-us/changelog'),
      src('Twilio', 'docs', 'docs', 'https://www.twilio.com/docs/usage/api'),
      src('Twilio', 'release', 'twilio-node-releases', 'https://api.github.com/repos/twilio/twilio-node/releases?per_page=10'),
    ],
  },
  {
    name: 'Resend',
    sources: [
      src('Resend', 'changelog', 'changelog', 'https://resend.com/changelog'),
      src('Resend', 'docs', 'api-reference', 'https://resend.com/docs/api-reference/introduction'),
      src('Resend', 'release', 'resend-node-releases', 'https://api.github.com/repos/resend/resend-node/releases?per_page=10'),
    ],
  },
  {
    name: 'Supabase',
    sources: [
      src('Supabase', 'changelog', 'changelog', 'https://supabase.com/changelog'),
      src('Supabase', 'docs', 'docs', 'https://supabase.com/docs/reference/javascript/introduction'),
      src('Supabase', 'release', 'supabase-js-releases', 'https://api.github.com/repos/supabase/supabase-js/releases?per_page=10'),
    ],
  },
  {
    name: 'Discord',
    sources: [
      src('Discord', 'changelog', 'changelog', 'https://discord.com/developers/docs/change-log'),
      src('Discord', 'docs', 'docs', 'https://discord.com/developers/docs/intro'),
    ],
  },
];

export function listRegistry(): ProviderRegistryEntry[] {
  return REGISTRY.map((entry) => ({ name: entry.name, sources: [...entry.sources] }));
}

export function registryForProviders(names: readonly string[]): RegistrySource[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return REGISTRY.filter((entry) => wanted.has(entry.name.toLowerCase()))
    .flatMap((entry) => entry.sources);
}

export function registryProviders(): string[] {
  return REGISTRY.map((entry) => entry.name);
}
