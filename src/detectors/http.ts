import type { Finding, SourceFile } from '../types.ts';
import { matchUrl } from '../providers.ts';
import { isCode, makeFinding } from './shared.ts';

const URL_LITERAL = /https?:\/\/[^\s'"`<>)\]}]+/;
const LOG_LINE =
  /\b(?:console|logger|log|debug|trace)\s*\.\s*(?:log|info|warn|error|debug|trace|dir)\s*\(/;
const PLAIN_CLIENT =
  /(^|[^\w$.])(fetch|got|superagent|node-fetch|undici|XMLHttpRequest)\s*\(/;
const CHAINED_CLIENT =
  /(^|[^\w$.])(axios|ky|superagent)\s*\.\s*[A-Za-z]+\s*\(/;

function clientOn(line: string): string | null {
  return line.match(PLAIN_CLIENT)?.[2] ?? line.match(CHAINED_CLIENT)?.[2] ?? null;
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
    file.lines.forEach((line, i) => {
      const number = i + 1;
      const client = clientOn(line);
      const url = line.match(URL_LITERAL)?.[0]?.replace(/[.,;:]+$/, '') ?? null;

      if (url && isReserved(url)) return;
      // Printing a URL is not consuming it; only client calls in log
      // lines still count, caught by the client branch below.
      if (url && !client && LOG_LINE.test(line)) return;
      if (url && (client || looksLikeApi(url))) {
        out.push(makeFinding('direct-http', file, number, line, {
          target: url,
          detail: client ? 'URL passed to an HTTP client' : 'absolute API URL',
          provider: matchUrl(url)?.name ?? null,
        }));
        return;
      }

      if (client) {
        out.push(makeFinding('direct-http', file, number, line, {
          target: null,
          detail: `${client} call, URL not a literal`,
          provider: null,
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
  if (RESERVED_HOSTS.has(hostname)) return true;
  const lastTwo = hostname.split('.').slice(-2).join('.');
  if (EXAMPLE_DOMAINS.has(lastTwo)) return true;
  return hostname.endsWith('.example')
    || hostname.endsWith('.test')
    || hostname.endsWith('.local');
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);
const RESERVED_HOSTS = new Set(['test', 'invalid', 'localhost.localdomain']);
const EXAMPLE_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
