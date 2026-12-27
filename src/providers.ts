/**
 * Maps a URL host or package name to the provider it belongs to, so the
 * report can group findings and point at the right changelog and spec.
 */
export interface ProviderMeta {
  name: string;
  changelog: string;
  spec: string | null;
}

interface Rule {
  meta: ProviderMeta;
  /** Matched against URLs (host + path) and package names. */
  match: RegExp;
  /** Matched against the URL hostname only, checked first for URLs. */
  host?: RegExp;
}

const RULES: Rule[] = [
  { meta: provider('Stripe'), match: /stripe|api\.stripe\.com/, host: /^api\.stripe\.com$/ },
  { meta: provider('Twilio', 'https://www.twilio.com/en-us/changelog'), match: /twilio|api\.twilio\.com/, host: /^api\.twilio\.com$/ },
  { meta: provider('OpenAI', 'https://platform.openai.com/docs/changelog'), match: /openai|api\.openai\.com/, host: /(^|\.)openai\.com$/ },
  { meta: provider('Anthropic', 'https://docs.anthropic.com/en/release-notes/api'), match: /anthropic|api\.anthropic\.com/, host: /(^|\.)anthropic\.com$/ },
  { meta: provider('Groq'), match: /groq|api\.groq\.com/, host: /(^|\.)groq\.com$/ },
  { meta: provider('xAI'), match: /x\.ai|api\.x\.ai/, host: /(^|\.)x\.ai$/ },
  { meta: provider('Mistral'), match: /mistral|api\.mistral\.ai/, host: /(^|\.)mistral\.ai$/ },
  { meta: provider('Cohere'), match: /cohere|api\.cohere\.ai/, host: /(^|\.)cohere\.ai$/ },
  { meta: provider('DeepSeek'), match: /deepseek/, host: /(^|\.)deepseek\.com$/ },
  { meta: provider('Replicate'), match: /replicate/, host: /(^|\.)replicate\.com$/ },
  { meta: provider('Hugging Face'), match: /huggingface|hf\.co/, host: /(^|\.)huggingface\.co$/ },
  { meta: provider('Plaid'), match: /plaid|api\.plaid\.com/, host: /(^|\.)plaid\.com$/ },
  { meta: provider('Shopify'), match: /shopify|myshopify\.com/ },
  { meta: provider('Square'), match: /squareup|api\.squareup\.com/ },
  { meta: provider('PayPal'), match: /paypal|api-m\.paypal\.com/ },
  { meta: provider('Slack', 'https://api.slack.com/changelog'), match: /slack|hooks\.slack\.com/ },
  { meta: provider('Discord', 'https://discord.com/developers/docs/change-log'), match: /discord(api)?\.com/ },
  { meta: provider('GitHub', 'https://github.blog/changelog/', 'https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json'), match: /api\.github\.com|octokit|@github/ },
  { meta: provider('SendGrid'), match: /sendgrid|api\.sendgrid\.com/ },
  { meta: provider('Mailgun'), match: /mailgun/ },
  { meta: provider('Resend', 'https://resend.com/changelog'), match: /resend/ },
  { meta: provider('Firebase'), match: /firebase|firestore|googleapis\.com\/firestore/ },
  { meta: provider('Supabase', 'https://supabase.com/changelog'), match: /supabase/ },
  { meta: provider('Datadog'), match: /datadog|api\.datadoghq/ },
  { meta: provider('Sentry'), match: /sentry\.io|@sentry/ },
  { meta: provider('AWS'), match: /amazonaws\.com|@aws-sdk|aws-sdk/ },
  { meta: provider('Google Cloud'), match: /googleapis\.com|@google-cloud/ },
  { meta: provider('Vercel'), match: /api\.vercel\.com|@vercel/ },
  { meta: provider('Clerk'), match: /clerk\.com|@clerk/ },
  { meta: provider('Algolia'), match: /algolia/ },
  { meta: provider('Mapbox'), match: /mapbox/ },
  { meta: provider('OpenTelemetry'), match: /opentelemetry|otel/ },
  { meta: provider('Zendesk', 'https://developer.zendesk.com/api-reference/changelog/changelog'), match: /zendesk/, host: /(^|\.)zendesk\.com$/ },
  { meta: provider('p5.js', 'https://github.com/processing/p5.js/releases'), match: /\bp5\.js\b|\bp5js\b/ },
];

function provider(name: string, changelog = '', spec: string | null = null): ProviderMeta {
  return { name, changelog, spec };
}

const KNOWN_PACKAGES = new Map<string, ProviderMeta>([
  ['stripe', { name: 'Stripe', changelog: 'https://stripe.com/docs/changelog', spec: 'https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.json' }],
  ['twilio', { name: 'Twilio', changelog: 'https://www.twilio.com/changelog', spec: null }],
  ['openai', { name: 'OpenAI', changelog: 'https://platform.openai.com/docs/changelog', spec: null }],
  ['@anthropic-ai/sdk', { name: 'Anthropic', changelog: 'https://docs.anthropic.com/en/release-notes/api', spec: null }],
  ['@aws-sdk/client-s3', { name: 'AWS', changelog: 'https://aws.amazon.com/about-aws/whats-new/', spec: null }],
  ['firebase-admin', { name: 'Firebase', changelog: 'https://firebase.google.com/support/release-notes', spec: null }],
  ['@supabase/supabase-js', { name: 'Supabase', changelog: 'https://supabase.com/docs/guides/resources/release-notes', spec: null }],
  ['octokit', { name: 'GitHub', changelog: 'https://github.blog/changelog/', spec: 'https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json' }],
  ['@slack/web-api', { name: 'Slack', changelog: 'https://api.slack.com/changelog', spec: null }],
  ['p5', { name: 'p5.js', changelog: 'https://github.com/processing/p5.js/releases', spec: null }],
]);

/** Returns the provider meta for a dependency name, if one is recognised. */
export function matchPackage(name: string): ProviderMeta | null {
  const exact = KNOWN_PACKAGES.get(name);
  if (exact) return exact;
  for (const rule of RULES) {
    if (rule.match.test(name)) return rule.meta;
  }
  return null;
}

/** Returns the provider meta for a URL, if one is recognised. */
export function matchUrl(url: string): ProviderMeta | null {
  const hostname = hostOf(url);
  if (hostname) {
    for (const rule of RULES) {
      if (rule.host && rule.host.test(hostname)) return rule.meta;
    }
  }
  for (const rule of RULES) {
    if (rule.match.test(url)) return rule.meta;
  }
  return null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Matches a provider name inside free text such as a route or env var. */
export function matchText(text: string): string | null {
  const lower = text.toLowerCase();
  for (const rule of RULES) {
    const name = rule.meta.name.toLowerCase();
    if (lower.includes(name)) return rule.meta.name;
  }
  for (const meta of KNOWN_PACKAGES.values()) {
    if (lower.includes(meta.name.toLowerCase())) return meta.name;
  }
  return null;
}

/**
 * Provider names worth watching. Rule metas only carry a name, so a
 * package entry with the same name donates its changelog and spec URLs;
 * otherwise a scanned Stripe repo would watch nothing.
 */
export function metaFor(name: string): ProviderMeta | null {
  const rule = RULES.find((entry) => entry.meta.name === name);
  if (!rule) return null;
  const known = [...KNOWN_PACKAGES.values()].find((meta) => meta.name === name);
  return {
    name,
    changelog: rule.meta.changelog || known?.changelog || '',
    spec: rule.meta.spec ?? known?.spec ?? null,
  };
}
