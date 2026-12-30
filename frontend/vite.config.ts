import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

/** Build/dev entry. `app.html` while the legacy single-file client still
 * occupies index.html; switched to `index.html` once the old file is deleted. */
const ENTRY = 'app.html';

/**
 * Vite configuration for the Inifore web client.
 *
 * - Dev server runs on 5173 (`INIFORE_FRONTEND_PORT`) and proxies `/api`,
 *   including the SSE stream at `/api/v1/events`, to the independent backend
 *   on 3000, so the browser always talks to its own origin — the same shape
 *   the production static server has.
 * - `vite build` writes `dist/`, which `frontend/server.ts` serves for
 *   `npm run app`.
 */
export default defineConfig(() => {
  const proxyTarget = (
    process.env['INIFORE_PROXY_TARGET']
    ?? process.env['INIFORE_API_URL']
    ?? `http://127.0.0.1:${process.env['PORT'] ?? '3000'}`
  ).replace(/\/+$/, '');
  const port = Number.parseInt(process.env['INIFORE_FRONTEND_PORT'] ?? '5173', 10);
  return {
    plugins: [react(), tailwindcss()],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          app: resolve(import.meta.dirname, ENTRY),
          lab: resolve(import.meta.dirname, 'lab.html'),
        },
      },
    },
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      proxy: {
        // Streaming proxy: SSE responses are passed through unbuffered.
        '/api': { target: proxyTarget, changeOrigin: false },
      },
    },
  };
});
