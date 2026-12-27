import type { Finding, SourceFile } from './types.ts';
import { matchUrl } from './providers.ts';

interface ResolveContext {
  envUrls: Map<string, string>;
  baseUrls: Map<string, string>;
  fileBaseUrls: Map<string, string[]>;
}

const ENV_REF = /process\.env(?:\.([A-Z0-9_]+)|\[\s*['"`]([A-Z0-9_]+)['"`]\s*\])|import\.meta\.env\.([A-Z0-9_]+)|os\.environ(?:\.get)?\(\s*['"`]([A-Z0-9_]+)['"`]\s*\)|os\.Getenv\(\s*['"`]([A-Z0-9_]+)['"`]\s*\)|getenv\(\s*['"`]([A-Z0-9_]+)['"`]\s*\)/g;
const BASE_ASSIGN = /\b([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*string\s*)?=\s*(['"`])(https?:\/\/[^'"`\n]+)\2/g;
const BASE_PROP = /\b(baseURL|baseUrl|base_uri|endpoint|apiUrl|api_url)\s*[:=]\s*(['"`])(https?:\/\/[^'"`\n]+)\2/g;
const BASE_NAME = /(BASE_URL|BASE_URI|ENDPOINT|API_URL|API_HOST|SERVICE_URL|BASEURL)/i;
const CONCAT_PATH = /(?:\+|,)\s*(['"`])(\/[^'"`\n]*)\1/;
const TEMPLATE_PATH = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}(\/[^\s`"'${}]*)/;

function redactSnippet(snippet: string): string {
  return snippet
    .replace(/((?:api[_-]?key|secret|token|password|credential|auth|access[_-]?key|private[_-]?key)[^'"`:=\s]*\s*[:=]\s*)(['"`]?)([^'"`\s,]+)(['"`]?)/ig, '$1$2[REDACTED]$4')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/g, '$1[REDACTED]')
    .replace(/(sk_(?:live|test)_[A-Za-z0-9]+)/g, '[REDACTED]');
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/[.,;]+$/, '').replace(/\/+$/, '');
}

function joinUrl(base: string, path: string): string {
  const b = normalizeUrl(base);
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${b}${p}`;
}

function envRefsIn(text: string): string[] {
  const names = new Set<string>();
  ENV_REF.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ENV_REF.exec(text)) !== null) {
    const name = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6];
    if (name) names.add(name);
  }
  return [...names];
}

function collectContext(files: readonly SourceFile[], findings: readonly Finding[]): ResolveContext {
  const envUrls = new Map<string, string>();
  const baseUrls = new Map<string, string>();
  const fileBaseUrls = new Map<string, string[]>();

  for (const finding of findings) {
    if (finding.pattern !== 'env-var' || !finding.target) continue;
    if (/^https?:\/\//.test(finding.target)) {
      const name = finding.snippet.match(/([A-Za-z_][A-Za-z0-9_]*)\s*[:=]/)?.[1];
      if (name && !envUrls.has(name)) envUrls.set(name, normalizeUrl(finding.target));
    }
  }

  for (const file of files) {
    const locals: string[] = [];
    for (const line of file.lines) {
      BASE_ASSIGN.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = BASE_ASSIGN.exec(line)) !== null) {
        const name = m[1];
        const url = normalizeUrl(m[3] ?? '');
        if (!name || !url) continue;
        if (BASE_NAME.test(name) || /_URL$|_URI$|_HOST$|_ENDPOINT$/i.test(name)) {
          baseUrls.set(name, url);
          envUrls.set(name, url);
        }
        locals.push(url);
      }
      BASE_PROP.lastIndex = 0;
      while ((m = BASE_PROP.exec(line)) !== null) {
        const url = normalizeUrl(m[3] ?? '');
        if (url) locals.push(url);
      }
      const envAssign = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['"`]?)(https?:\/\/[^\s'"`]+)\2/);
      if (envAssign?.[1] && envAssign[3]) envUrls.set(envAssign[1], normalizeUrl(envAssign[3]));
    }
    if (locals.length > 0) fileBaseUrls.set(file.path, [...new Set(locals)]);
  }

  return { envUrls, baseUrls, fileBaseUrls };
}

function resolveFinding(finding: Finding, ctx: ResolveContext): Finding {
  const redacted = redactSnippet(finding.snippet);
  const base: Finding = redacted === finding.snippet ? finding : { ...finding, snippet: redacted };
  if (finding.pattern !== 'direct-http') return base;
  if (finding.target && /^https?:\/\//.test(finding.target)) return base;

  const refs = envRefsIn(finding.snippet);
  for (const ref of refs) {
    const envUrl = ctx.envUrls.get(ref);
    if (!envUrl) continue;
    const pathMatch = finding.snippet.match(CONCAT_PATH)?.[2] ?? (finding.target?.startsWith('/') ? finding.target : null);
    const resolved = pathMatch ? joinUrl(envUrl, pathMatch) : envUrl;
    return {
      ...base,
      target: resolved,
      provider: matchUrl(resolved)?.name ?? base.provider,
      confidence: 'probable',
      detail: `${base.detail}; resolved via ${ref}`,
    };
  }

  const tmpl = finding.snippet.match(TEMPLATE_PATH);
  if (tmpl?.[1] && tmpl[2]) {
    const name = tmpl[1];
    const path = tmpl[2].replace(/\$\{[^}]*\}/g, ':param').replace(/[`'"\s),]+$/g, '');
    const baseUrl = ctx.envUrls.get(name) ?? ctx.baseUrls.get(name);
    if (baseUrl) {
      const resolved = joinUrl(baseUrl, path);
      return {
        ...base,
        target: resolved,
        provider: matchUrl(resolved)?.name ?? base.provider,
        confidence: 'probable',
        detail: `${base.detail}; resolved via ${name}`,
      };
    }
  }

  if (finding.target && finding.target.startsWith('/')) {
    const localBases = ctx.fileBaseUrls.get(finding.file) ?? [];
    if (localBases.length === 1) {
      const resolved = joinUrl(localBases[0], finding.target);
      return {
        ...base,
        target: resolved,
        provider: matchUrl(resolved)?.name ?? base.provider,
        confidence: 'probable',
        detail: `${base.detail}; resolved from file baseURL`,
      };
    }
  }

  if (!finding.target) {
    return { ...base, confidence: 'unresolved' };
  }
  return base;
}

function dedupe(findings: readonly Finding[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const f of findings) {
    const key = `${f.pattern}|${f.provider ?? ''}|${f.target ?? ''}|${f.file}|${f.line}|${f.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/** Post-process findings: resolve cross-file refs, redact secrets, dedupe. */
export function resolveFindings(files: readonly SourceFile[], findings: readonly Finding[]): Finding[] {
  const ctx = collectContext(files, findings);
  return dedupe(findings.map((finding) => resolveFinding(finding, ctx)));
}
