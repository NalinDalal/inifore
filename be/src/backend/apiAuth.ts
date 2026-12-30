import type { IncomingMessage } from 'node:http';
import type { Database } from './db.ts';
import type { WebConfig } from './config.ts';
import { authFromRequest } from './auth.ts';
import { constantTimeEqual } from './crypto.ts';
import { assertAllowedOrigin, HttpError } from './http.ts';
import { apiKeyAuth } from './ai/credentials.ts';
import { readApiBody } from './routes/context.ts';

export interface ApiAuth {
  userId: string;
  viaKey: boolean;
  csrfToken: string | null;
}

/**
 * Shared authentication for the backend JSON API: either a dl_live_ API key
 * (bearer, scope-checked) or the browser session cookie plus CSRF on writes.
 * Used by /api/v1/* and the mounted /api/ai/* routes.
 */
export function createApiAuth(db: Database, config: WebConfig): {
  requireApi(req: IncomingMessage, scope?: 'read' | 'write'): Promise<ApiAuth>;
  readApiSecured(req: IncomingMessage, auth: ApiAuth): Promise<Record<string, string>>;
} {
  async function requireApi(req: IncomingMessage, scope: 'read' | 'write' = 'read'): Promise<ApiAuth> {
    const match = /^Bearer\s+(.+)$/i.exec(String(req.headers['authorization'] ?? ''));
    if (match) {
      const key = await apiKeyAuth(db, match[1].trim(), 'read');
      if (!key) throw new HttpError(401, 'invalid API key');
      if (scope === 'write' && !key.scopes.includes('write')) throw new HttpError(403, 'insufficient API key scope');
      return { userId: key.userId, viaKey: true, csrfToken: null };
    }
    const auth = await authFromRequest(db, req, config.secret);
    if (!auth) throw new HttpError(401, 'authentication required');
    return { userId: auth.user.id, viaKey: false, csrfToken: auth.csrf };
  }

  async function readApiSecured(req: IncomingMessage, auth: ApiAuth): Promise<Record<string, string>> {
    const body = await readApiBody(req);
    if (!auth.viaKey) {
      assertAllowedOrigin(req, [config.publicUrl, config.frontendUrl, ...(config.production ? [] : ['http://127.0.0.1:5173', 'http://localhost:5173'])]);
      const supplied = String(req.headers['x-csrf-token'] ?? '') || (body['_csrf'] ?? '');
      if (!supplied || auth.csrfToken === null || !constantTimeEqual(supplied, auth.csrfToken)) {
        throw new HttpError(403, 'invalid CSRF token');
      }
    }
    return body;
  }

  return { requireApi, readApiSecured };
}
