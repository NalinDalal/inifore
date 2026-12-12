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
