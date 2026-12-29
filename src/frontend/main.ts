import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Standalone frontend dev server. Serves the static client and proxies `/api`
 * (including the SSE stream at `/api/v1/events`) to the independent backend.
 * Stopping this server never affects the backend.
 */
export async function startFrontend(): Promise<void> {
  const port = Number.parseInt(process.env['INIFORE_FRONTEND_PORT'] ?? '5173', 10);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const indexPath = join(import.meta.dirname, '..', '..', 'frontend', 'index.html');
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
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        error: `Inifore backend is not reachable at ${proxyTarget}. Start it with npm run dev:backend.`,
      }));
    });
    res.on('close', () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      proxy(req, res);
      return;
    }
    if (url.pathname !== '/' && url.pathname !== '/index.html') {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end('{"error":"not found"}\n');
      return;
    }
    try {
      const html = await readFile(indexPath);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(html);
    } catch {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end('{"error":"frontend index.html is missing"}\n');
    }
  });

  server.listen(port, host, () => {
    console.log(`[inifore-frontend] listening on http://${host}:${port} (static client; API proxied to ${proxyTarget})`);
  });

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
