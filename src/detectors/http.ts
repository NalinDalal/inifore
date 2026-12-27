import type { Finding, SourceFile } from '../types.ts';
import { matchUrl } from '../providers.ts';
import { isCode, makeFinding } from './shared.ts';

const URL_LITERAL = /https?:\/\/[^\s'"`<>)\]}]+/;
const LOG_LINE =
  /\b(?:console|logger|log|debug|trace)\s*\.\s*(?:log|info|warn|error|debug|trace|dir)\s*\(/;
const PLAIN_CLIENT =
  /(^|[^\w$.])(fetch|got|superagent|node-fetch|undici|XMLHttpRequest|RestTemplate|WebClient|OkHttpClient|HttpClient|Faraday|HTTParty)\s*[\.(]/;
const CHAINED_CLIENT =
  /(^|[^\w$.])(axios|ky|superagent|requests|httpx)\s*\.\s*(get|post|put|patch|delete|options|head|request|send)\s*\(/i;
const GO_HTTP = /(^|[^\w$.])(http\.(?:Get|Post|Head|PostForm|NewRequest)|http\.Client)\s*[\.(]/;
const METHOD_CALL = /\.(get|post|put|patch|delete|options|head|request)\s*\(/i;
const STRING_ARG = /(?:\(\s*|,\s*|url\s*:\s*|baseURL\s*:\s*|endpoint\s*:\s*|uri\s*:\s*|path\s*:\s*)(['"`])((?:https?:\/\/|\/)[^'"`\n]*?)\1/;
const TEMPLATE_ARG = /(?:\(\s*|,\s*|url\s*:\s*|baseURL\s*:\s*|endpoint\s*:\s*|uri\s*:\s*|path\s*:\s*)(`)((?:https?:\/\/|\/)[^`\n]*?)`/;
const URL_PROP = /\b(?:url|baseURL|endpoint|uri|href)\s*:\s*(['"`])((?:https?:\/\/|\/)[^'"`\n]*?)\1/;
const CONFIG_FILE = /(?:^|\/)(?:\.env(?:\..+)?|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|.*\.ya?ml|.*\.yml|.*\.json|.*\.toml|.*\.tf|.*\.hcl|.*\.properties|.*\.ini|.*\.conf|.*\.xml|Dockerfile|Procfile|.*\.config\.[^/]+)$/i;

function clientOn(line: string): string | null {
  return line.match(PLAIN_CLIENT)?.[2]
    ?? line.match(CHAINED_CLIENT)?.[2]
    ?? line.match(GO_HTTP)?.[2]
    ?? null;
}

function isConfigFile(path: string): boolean {
  return CONFIG_FILE.test(path);
}

function normalizeTemplate(value: string): string {
  return value.replace(/\$\{[^}]*\}/g, ':param').replace(/[.,;:]+$/, '');
}

function extractTarget(line: string, absoluteUrl: string | null): { target: string | null; method: string | null } {
  if (absoluteUrl) {
    const m = line.match(METHOD_CALL);
    return { target: absoluteUrl, method: m?.[1]?.toUpperCase() ?? null };
  }
  const tmpl = line.match(TEMPLATE_ARG)?.[2];
  if (tmpl) {
    const m = line.match(METHOD_CALL);
    return { target: normalizeTemplate(tmpl), method: m?.[1]?.toUpperCase() ?? null };
  }
  const str = line.match(STRING_ARG)?.[2] ?? line.match(URL_PROP)?.[2];
  if (str) {
    const m = line.match(METHOD_CALL);
    return { target: str.replace(/[.,;:]+$/, ''), method: m?.[1]?.toUpperCase() ?? null };
  }
  return { target: null, method: null };
}

/**
 * Direct HTTP consumption. A URL only counts when it sits in a call or
 * looks like an API endpoint, so doc links and package registry URLs in
 * prose stay out of the inventory.
 */
export function detectHttp(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    if (!isCode(file)) continue;
    const config = isConfigFile(file.path);
    file.lines.forEach((line, i) => {
      const number = i + 1;
      const client = clientOn(line);
      const url = line.match(URL_LITERAL)?.[0]?.replace(/[.,;:]+$/, '') ?? null;

      if (url && isReserved(url)) return;
      // Schema/metadata URLs in config are not API integrations.
      if (url && config && !client && !matchUrl(url) && (/"\$schema"\s*:/.test(line) || /\/schemas?\//i.test(url))) return;
      // Printing a URL is not consuming it; only client calls in log
      // lines still count, caught by the client branch below.
      if (url && !client && LOG_LINE.test(line)) return;
      if (url && (client || looksLikeApi(url) || config || matchUrl(url))) {
        const { method } = extractTarget(line, url);
        const known = matchUrl(url) !== null;
        const label = method
          ? `${method} request URL`
          : (client ? 'URL passed to an HTTP client' : (config ? 'external URL in config' : 'absolute API URL'));
        out.push(makeFinding('direct-http', file, number, line, {
          target: url,
          detail: label,
          provider: matchUrl(url)?.name ?? null,
          confidence: (client || known || looksLikeApi(url)) ? 'definite' : 'probable',
        }));
        return;
      }

      if (client) {
        const { target, method } = extractTarget(line, null);
        out.push(makeFinding('direct-http', file, number, line, {
          target,
          detail: target
            ? `${method ? `${method} ` : ''}${client} call`
            : `${client} call, URL not a literal`,
          provider: target ? matchUrl(target)?.name ?? null : null,
          confidence: target ? 'definite' : 'unresolved',
        }));
      }
    });
  }

  return out;
}

function looksLikeApi(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (LOCAL_HOSTS.has(parsed.hostname)) return true;
  if (parsed.hostname.startsWith('api.') || parsed.hostname.includes('.api.')) return true;
  return /\/(api|v\d+)(\/|$)/.test(parsed.pathname);
}

/** Documentation and fixture hosts, never a real dependency. */
function isReserved(url: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  const lower = hostname.toLowerCase();
  if (RESERVED_HOSTS.has(lower)) return true;
  const lastTwo = lower.split('.').slice(-2).join('.');
  if (EXAMPLE_DOMAINS.has(lastTwo)) return true;
  if (lower.endsWith('.example') || lower.endsWith('.test') || lower.endsWith('.local') || lower.endsWith('.localhost')) return true;
  if (NON_API_HOSTS.has(lower)) return true;
  if (lower === 'github.com' || lower === 'www.github.com') return true;
  if (lower.endsWith('.github.io')) return true;
  return false;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);
const RESERVED_HOSTS = new Set(['test', 'invalid', 'localhost.localdomain']);
const EXAMPLE_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
const NON_API_HOSTS = new Set([
  'registry.npmjs.org',
  'www.npmjs.com',
  'npmjs.com',
  'pypi.org',
  'files.pythonhosted.org',
  'rubygems.org',
  'crates.io',
  'pkg.go.dev',
  'repo.maven.apache.org',
  'maven.apache.org',
  'packagist.org',
  'nuget.org',
  'www.nuget.org',
  'hub.docker.com',
  'docs.rs',
  'readthedocs.io',
  'json-schema.org',
  'www.w3.org',
  'schemas.openxmlformats.org',
  'schemas.android.com',
  'developer.android.com',
  'www.gradle.org',
  'gradle.org',
  'vitejs.dev',
  'tailwindcss.com',
  'turbo.build',
  'biomejs.dev',
]);
