import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Standalone frontend dev server. Serves only static client files; all data
 * comes from the independent backend process over its HTTP API. Stopping
 * this server never affects the backend.
 */
export async function startFrontend(): Promise<void> {
  const port = Number.parseInt(process.env['INIFORE_FRONTEND_PORT'] ?? '4322', 10);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const indexPath = join(import.meta.dirname, '..', '..', 'frontend', 'index.html');

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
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
    console.log(`[inifore-frontend] listening on http://${host}:${port} (static client; backend is separate)`);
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
