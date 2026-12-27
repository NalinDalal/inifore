import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scan } from '../src/scan.ts';

async function makeRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'inifore-v3-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  return root;
}

test('discovery v3: resolves env/baseURL and classifies confidence', async () => {
  const root = await makeRepo({
    '.env': 'PARTNER_BASE_URL=https://api.partner.example.com\nSTRIPE_API_KEY=' + 'sk_' + 'test_' + 'secret123' + '\n',
    'src/client.ts': [
      "const BASE_URL = 'https://api.acme.io';",
      "export async function getUser(id: string) {",
      "  return fetch(`${BASE_URL}/v1/users/${id}`);",
      "}",
      "export async function callPartner() {",
      "  return fetch(process.env.PARTNER_BASE_URL + '/v1/widgets');",
      "}",
      "export async function dynamic(path: string) {",
      "  return fetch(process.env.UNKNOWN_URL + path);",
      "}",
    ].join('\n'),
  });

  try {
    const inventory = await scan(root);
    const http = inventory.findings.filter((f) => f.pattern === 'direct-http');

    const resolvedBase = http.find((f) => String(f.target).includes('api.acme.io/v1/users'));
    assert.ok(resolvedBase, 'baseURL + path resolved');
    assert.equal(resolvedBase.confidence, 'probable');
    assert.match(resolvedBase.detail, /resolved (from file baseURL|via BASE_URL)/);

    const resolvedEnv = http.find((f) => String(f.target).includes('api.partner.example.com/v1/widgets'));
    assert.ok(resolvedEnv, 'env URL + path resolved');
    assert.equal(resolvedEnv.confidence, 'probable');
    assert.match(resolvedEnv.detail, /resolved via PARTNER_BASE_URL/);

    const unresolved = http.find((f) => f.detail.includes('URL not a literal') && f.snippet.includes('UNKNOWN_URL'));
    assert.ok(unresolved, 'dynamic unresolved call preserved');
    assert.equal(unresolved.confidence, 'unresolved');
    assert.equal(unresolved.target, null);

    const redacted = inventory.findings.find((f) => f.file === '.env' && String(f.snippet).includes('STRIPE_API_KEY'));
    assert.ok(redacted, 'secret config signal found');
    assert.match(redacted.snippet, /\[REDACTED\]/);
    assert.equal(redacted.snippet.includes('sk_' + 'test_' + 'secret123'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('discovery v3: classifies direction and config signals', async () => {
  const root = await makeRepo({
    'app.py': [
      'import requests',
      'requests.get("https://api.github.com/repos/acme/app")',
      '',
      'from fastapi import FastAPI',
      'app = FastAPI()',
      '@app.get("/health")',
      'def health(): return {"ok": True}',
    ].join('\n'),
    'docker-compose.yml': [
      'services:',
      '  app:',
      '    environment:',
      "      - OPENAI_API_KEY=" + 'sk_' + 'live_' + 'abc123',
      '      - BILLING_URL=https://billing.example.com/api',
    ].join('\n'),
  });

  try {
    const inventory = await scan(root);
    const outbound = inventory.findings.find((f) => f.target === 'https://api.github.com/repos/acme/app');
    assert.ok(outbound);
    assert.equal(outbound.direction, 'outbound');

    const route = inventory.findings.find((f) => f.pattern === 'route');
    assert.ok(route);
    assert.equal(route.direction, 'inbound');

    const secret = inventory.findings.find((f) => f.target === 'OPENAI_API_KEY');
    assert.ok(secret);
    assert.equal(secret.confidence, 'probable');
    assert.match(secret.snippet, /\[REDACTED\]/);
    assert.equal(secret.snippet.includes('sk_' + 'live_' + 'abc123'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
