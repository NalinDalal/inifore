import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Static frontend server for the built client (`frontend/dist`).
 *
 * Serves the Vite build with correct Content-Type headers, rejects path
 * traversal, and proxies `/api` — including the SSE stream at
 * `/api/v1/events` — to the independent backend. Stopping this server never
 * affects the backend. In development, `npm run dev` uses the Vite dev
 * server instead; this file is what `npm run app` and `npm run frontend`
 * run.
 */

/** Content types for the extensions a Vite build emits. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function contentTypeFor(pathname: string): string {
  const dot = pathname.lastIndexOf('.');
  const type = dot >= 0 ? CONTENT_TYPES[pathname.slice(dot).toLowerCase()] : undefined;
  return type ?? 'application/octet-stream';
}

function sendJson(res: ServerResponse, status: number, payload: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(payload);
}

/** Start the frontend server; resolves once it is listening. */
export async function startFrontend(): Promise<void> {
  const port = Number.parseInt(process.env['INIFORE_FRONTEND_PORT'] ?? '5173', 10);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const distDir = join(import.meta.dirname, 'dist');
  const proxyTarget = (
    process.env['INIFORE_PROXY_TARGET']
    ?? process.env['INIFORE_API_URL']
    ?? `http://127.0.0.1:${process.env['PORT'] ?? '3000'}`
  ).replace(/\/+$/, '');
  let target: URL;
  try {
    target = new URL(proxyTarget);
  } catch {
    throw new Error(`INIFORE_PROXY_TARGET is not a valid URL: ${proxyTarget}`);
  }
  const requestUpstream = target.protocol === 'https:' ? httpsRequest : httpRequest;

  const proxy = (req: IncomingMessage, res: ServerResponse): void => {
    const upstream = requestUpstream(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: target.host },
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, 502, JSON.stringify({
        error: `Inifore backend is not reachable at ${proxyTarget}. Start it with npm run dev:backend.`,
      }));
    });
    res.on('close', () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  };

  /** Resolve a URL path to a file inside dist, or null when it escapes. */
  const resolveFile = async (pathname: string): Promise<string | null> => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    const relative = decoded === '/' || decoded === '/index.html' ? null : decoded.replace(/^\/+/, '');
    if (relative === null) {
      // The build entry is index.html once the legacy client is gone, and
      // app.html during the transition.
      for (const candidate of ['index.html', 'app.html']) {
        const file = join(distDir, candidate);
        try {
          if ((await stat(file)).isFile()) return file;
        } catch {
          /* try the next candidate */
        }
      }
      return null;
    }
    const file = normalize(join(distDir, relative));
    if (file !== distDir && !file.startsWith(distDir + sep)) return null;
    try {
      return (await stat(file)).isFile() ? file : null;
    } catch {
      return null;
    }
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      proxy(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, '{"error":"method not allowed"}\n');
      return;
    }
    const file = await resolveFile(url.pathname);
    if (!file) {
      sendJson(res, 404, '{"error":"not found"}\n');
      return;
    }
    try {
      const body = await readFile(file);
      const isHtml = file.endsWith('.html');
      res.statusCode = 200;
      res.setHeader('Content-Type', contentTypeFor(file));
      res.setHeader('Cache-Control', isHtml ? 'no-store' : 'public, max-age=3600');
      res.setHeader('Content-Length', body.byteLength);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      sendJson(res, 500, '{"error":"frontend build is missing. Run npm run frontend:build first."}\n');
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  console.log(`[inifore-frontend] listening on http://${host}:${port} (built client; API proxied to ${proxyTarget})`);

  const shutdown = (signal: string): void => {
    console.log(`[inifore-frontend] ${signal} received, stopping frontend only`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startFrontend().catch((error: unknown) => {
    console.error('[inifore-frontend] failed to start:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
