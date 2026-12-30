/**
 * Inifore API client CLI. Talks only to the independent backend process over
 * HTTP; it contains no backend code and works against any backend URL.
 *
 * Usage:
 *   node src/cli-api.ts health
 *   node src/cli-api.ts dashboard
 *   node src/cli-api.ts repos
 *   node src/cli-api.ts changes [--filter breaking]
 *   node src/cli-api.ts change <id>
 *   node src/cli-api.ts pulls
 *
 * Config: INIFORE_API_URL (default http://127.0.0.1:3000),
 *         INIFORE_API_KEY (dl_live_… bearer key, read scope is enough).
 *         Flags: --api <url>, --key <dl_live_…>
 */
function flag(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index < 0) return null;
  return argv[index + 1] ?? null;
}

async function main(argv: string[]): Promise<number> {
  const command = argv.find((a) => !a.startsWith('--') && !a.startsWith('-')) ?? 'health';
  const positional = argv.filter((a) => !a.startsWith('--'));
  const base = (flag(argv, '--api') ?? process.env['INIFORE_API_URL'] ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const key = flag(argv, '--key') ?? process.env['INIFORE_API_KEY'] ?? '';
  const filter = flag(argv, '--filter') ?? 'all';

  const routes: Record<string, string> = {
    health: '/api/v1/healthz',
    dashboard: '/api/v1/dashboard',
    repos: '/api/v1/repos',
    changes: `/api/v1/changes?filter=${encodeURIComponent(filter)}&limit=50`,
    pulls: '/api/v1/pulls',
  };
  let path = routes[command];
  if (command === 'change') {
    const id = positional[positional.indexOf('change') + 1];
    if (!id) {
      console.error('usage: cli-api change <id>');
      return 2;
    }
    path = `/api/v1/changes/${encodeURIComponent(id)}`;
  }
  if (!path) {
    console.error(`unknown command: ${command}`);
    console.error('available: health, dashboard, repos, changes [--filter X], change <id>, pulls');
    return 2;
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  let res: Response;
  try {
    res = await fetch(base + path, { headers });
  } catch (error) {
    console.error(`could not reach backend at ${base}: ${error instanceof Error ? error.message : String(error)}`);
    console.error('start it with: npm run backend');
    return 1;
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    console.error(`backend returned ${res.status}: ${body && typeof body === 'object' && 'error' in body ? String(body.error) : 'request failed'}`);
    return 1;
  }
  console.log(JSON.stringify(body, null, 2));
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
