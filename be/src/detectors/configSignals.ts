import type { Finding, SourceFile } from '../types.ts';
import { matchText, matchUrl } from '../providers.ts';
import { makeFinding } from './shared.ts';

const CONFIG_FILE = /(?:^|\/)(?:\.env(?:\..+)?|[^/]+\.(?:ya?ml|json|toml|tf|hcl|properties|ini|conf|xml)|docker-compose[^/]*|compose[^/]*|Dockerfile|Procfile)$/i;
const SECRET_NAME = /(?:^|[_\-.])(api[_-]?key|secret|token|password|credential|auth|access[_-]?key|private[_-]?key)(?:$|[_\-.])/i;
const ENDPOINT_NAME = /(?:^|[_\-.])(base[_-]?url|endpoint|api[_-]?url|api[_-]?host|host|url|uri|webhook|graphql|grpc)(?:$|[_\-.])/i;
const PROVIDER_HINT = /stripe|twilio|openai|anthropic|slack|discord|github|sendgrid|mailgun|resend|firebase|supabase|datadog|sentry|aws|google|gcp|vercel|clerk|algolia|mapbox|plaid|shopify|paypal|square|zendesk|hubspot|salesforce|notion|linear|jira|cloudflare|azure|openrouter|groq|mistral|cohere|deepseek|replicate|huggingface|pinecone|qdrant|weaviate|segment|amplitude|mixpanel|posthog|pusher|ably|twenty|apollo/i;

const ENV_LINE = /^\s*(?:-\s*)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const KV_LINE = /^\s*(?:-\s*)?["']?([A-Za-z_][A-Za-z0-9_.\-]*)["']?\s*[:=]\s*["']?([^"'\n#]+)["']?/;
const URL_VALUE = /https?:\/\/[^\s"'`<>)\]}]+/;

function isConfig(file: SourceFile): boolean {
  return CONFIG_FILE.test(file.path);
}

function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/^['"]|['"]$/g, '');
  if (!v) return true;
  if (/^(changeme|change_me|your[_-]|example|dummy|placeholder|todo|xxx+|<.+>|\$\{.+\}|process\.env\.|env\()/i.test(v)) return true;
  return false;
}

function providerFor(name: string, value: string): string | null {
  return matchText(name) ?? matchText(value) ?? (URL_VALUE.test(value) ? matchUrl(value.match(URL_VALUE)?.[0] ?? '')?.name ?? null : null);
}

function isInteresting(name: string, value: string): boolean {
  if (SECRET_NAME.test(name) || ENDPOINT_NAME.test(name)) return true;
  if (PROVIDER_HINT.test(name)) return true;
  if (URL_VALUE.test(value) && matchUrl(value.match(URL_VALUE)?.[0] ?? '')) return true;
  return false;
}

/**
 * Config/infra signals: API keys, secrets, base URLs, and endpoint hosts
 * declared in env/config/infra files. These are probable third-party
 * integration points even when no code call site is visible.
 */
export function detectConfigSignals(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();

  for (const file of files) {
    if (!isConfig(file)) continue;
    file.lines.forEach((line, i) => {
      const n = i + 1;
      const m = line.match(ENV_LINE) ?? line.match(KV_LINE);
      if (!m) return;
      const name = m[1] ?? '';
      const rawValue = (m[2] ?? '').trim();
      if (!name || !isInteresting(name, rawValue)) return;

      const url = rawValue.match(URL_VALUE)?.[0]?.replace(/[.,;:]+$/, '') ?? null;
      const provider = providerFor(name, rawValue);
      const key = `${file.path}:${name}:${url ?? ''}`;
      if (seen.has(key)) return;
      seen.add(key);

      const hasSecret = SECRET_NAME.test(name);
      const hasEndpoint = ENDPOINT_NAME.test(name) || url !== null;
      if (!hasSecret && !hasEndpoint && !provider) return;
      if (url && isPlaceholder(url)) return;

      const detail = url
        ? `configured API endpoint (${name})`
        : (hasSecret ? `configured API credential (${name})` : `configured API setting (${name})`);
      out.push(makeFinding('env-var', file, n, line, {
        target: url ?? name,
        detail,
        provider,
        confidence: url || provider ? 'probable' : 'probable',
      }));
    });
  }

  return out;
}
