import type { Finding, SourceFile } from '../types.ts';
import { isCode, makeFinding } from './shared.ts';

const ROUTE_CALL =
  /(?:^|[^\w$.])(?:app|router|server|route|r|api|fastify|hono)\s*\.\s*(get|post|put|patch|delete|options|head|all|use)\s*\(\s*(['"`])([^'"`\n]+)\2/gi;
const DECORATOR_ROUTE =
  /@(?:Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(\s*(['"`])([^'"`\n]*)\1\s*\)/g;
const FASTAPI_ROUTE =
  /@(?:[A-Za-z_][\w.]*)\s*\.\s*(get|post|put|patch|delete|options|head|api_route|route)\s*\(\s*(['"`])([^'"`\n]+)\2/gi;
const GO_HANDLEFUNC =
  /(?:http\.HandleFunc|\.HandleFunc|\.Handle)\s*\(\s*(['"`])([^'"`\n]+)\1/gi;
const NEXT_ROUTE_FILE = /(?:^|\/)(?:app|pages)\/.+\/route\.[mc]?[jt]sx?$/;
const NEXT_API_FILE = /(?:^|\/)pages\/api\/.+\.[mc]?[jt]sx?$/;
const NEXT_METHOD_EXPORT = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b|export\s+const\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s*=/g;

function isRouteCode(file: SourceFile): boolean {
  if (!isCode(file)) return false;
  return /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb|go|java|kt|php|cs)$/.test(file.path) || file.path.endsWith('.vue') || file.path.endsWith('.svelte');
}

function normalizePath(path: string): string {
  if (!path.startsWith('/')) return `/${path}`;
  return path;
}

function hasDynamic(path: string): boolean {
  return /[:*{}<>]|\/\$\{/.test(path);
}

/**
 * API routes exposed by the codebase itself (server/handler definitions).
 * Complements direct-http, which tracks third-party API consumption.
 */
export function detectRoutes(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();

  function push(file: SourceFile, line: number, raw: string, method: string, path: string, detail: string): void {
    const target = `${method.toUpperCase()} ${normalizePath(path)}`;
    const key = `${file.path}:${line}:${target}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(makeFinding('route', file, line, raw, {
      target,
      detail: hasDynamic(path) ? `${detail} (dynamic path)` : detail,
      provider: null,
    }));
  }

  for (const file of files) {
    if (!isRouteCode(file)) continue;

    file.lines.forEach((line, i) => {
      const n = i + 1;

      for (const m of line.matchAll(ROUTE_CALL)) {
        const method = m[1] ?? 'ALL';
        const path = m[3] ?? '';
        if (!path.startsWith('/') && !path.startsWith('http')) continue;
        if (path.startsWith('http')) continue;
        if (/webhook|hook/i.test(path)) continue; // owned by webhook detector
        push(file, n, line, method, path, 'route handler');
      }

      for (const m of line.matchAll(FASTAPI_ROUTE)) {
        const method = m[1] ?? 'ALL';
        const path = m[3] ?? '';
        if (!path.startsWith('/')) continue;
        push(file, n, line, method, path, 'route decorator');
      }

      for (const m of line.matchAll(DECORATOR_ROUTE)) {
        const path = m[2] ?? '';
        const method = line.match(/@(Get|Post|Put|Patch|Delete|Options|Head|All)\b/)?.[1] ?? 'ALL';
        push(file, n, line, method, path || '/', 'route decorator');
      }

      for (const m of line.matchAll(GO_HANDLEFUNC)) {
        const path = m[2] ?? '';
        if (!path.startsWith('/')) continue;
        push(file, n, line, 'ANY', path, 'HTTP handler');
      }

      if (NEXT_ROUTE_FILE.test(file.path) || NEXT_API_FILE.test(file.path)) {
        for (const m of line.matchAll(NEXT_METHOD_EXPORT)) {
          const method = m[1] ?? m[2] ?? 'GET';
          const apiPath = file.path
            .replace(/^.*?(?:^|\/)(?:app|pages)/, '')
            .replace(/\/route\.[mc]?[jt]sx?$/, '')
            .replace(/\.[mc]?[jt]sx?$/, '')
            .replace(/\/index$/, '')
            .replace(/\[([^\]]+)\]/g, ':$1') || '/';
          push(file, n, line, method, apiPath, 'Next.js API route');
        }
      }
    });
  }

  return out;
}
