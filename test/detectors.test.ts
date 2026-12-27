import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SourceFile } from '../src/types.ts';
import { detectEnv } from '../src/detectors/env.ts';
import { detectGenerated } from '../src/detectors/generated.ts';
import { detectGraphql } from '../src/detectors/graphql.ts';
import { detectHttp } from '../src/detectors/http.ts';
import { detectRpc } from '../src/detectors/rpc.ts';
import { detectSdk } from '../src/detectors/sdk.ts';
import { detectStreaming } from '../src/detectors/streaming.ts';
import { detectWebhook } from '../src/detectors/webhook.ts';
import { detectRoutes } from '../src/detectors/routes.ts';

function file(path: string, content: string): SourceFile {
  return { path, content, lines: content.split('\n') };
}

test('direct http: fetch, axios, and bare URLs', () => {
  const findings = detectHttp([
    file('src/a.ts', [
      "const r = await fetch('https://api.stripe.com/v1/charges');",
      "const c = await axios.get('/local/path');",
      'export const x = 1;',
    ].join('\n')),
  ]);

  assert.equal(findings.length, 2);
  assert.equal(findings[0].pattern, 'direct-http');
  assert.equal(findings[0].provider, 'Stripe');
  assert.equal(findings[0].line, 1);
  assert.match(findings[1].detail, /axios call/);
});

test('direct http: markdown prose is ignored', () => {
  const findings = detectHttp([file('README.md', 'see https://api.example.com/docs')]);
  assert.equal(findings.length, 0);
});

test('direct http: registry and doc links are not API findings', () => {
  const findings = detectHttp([
    file('package.json', '"homepage": "https://github.com/acme/tool#readme"'),
    file('src/link.ts', "const docs = 'https://registry.npmjs.org/left-pad';"),
  ]);
  assert.equal(findings.length, 0);
});

test('direct http: reserved fixture hosts are dropped even in calls', () => {
  const findings = detectHttp([
    file('tests/api.test.ts', "await fetch('https://api.example.com/v1/users');"),
    file('src/prod.ts', "await fetch('https://api.openai.com/v1/chat');"),
  ]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].provider, 'OpenAI');
});

test('direct http: local and versioned endpoints still count', () => {
  const findings = detectHttp([
    file('src/local.ts', "const base = 'http://localhost:8080';"),
    file('src/remote.ts', "const u = 'https://api.acme.com/v1/users';"),
  ]);
  assert.equal(findings.length, 2);
  assert.equal(findings[0].detail, 'absolute API URL');
});

test('direct http: printing a url in a log line is not consumption', () => {
  const findings = detectHttp([
    file('specs/serve.mjs', "console.log('serving http://127.0.0.1:8899/spec.json');"),
    file('src/ok.ts', "logger.info(`GET ${'https://api.acme.com/v1/users'}`);"),
    file('src/call.ts', "await fetch('http://localhost:8080/api');"),
  ]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].file, 'src/call.ts');
});

test('sdk: manifest dependency plus import sites', () => {
  const findings = detectSdk([
    file('package.json', JSON.stringify({
      dependencies: { stripe: '^14.0.0', 'left-pad': '^1.0.0' },
    }, null, 2)),
    file('src/pay.ts', "import Stripe from 'stripe';\nconst s = new Stripe('sk');"),
  ]);

  const manifest = findings.filter((f) => f.file === 'package.json');
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].provider, 'Stripe');

  const imports = findings.filter((f) => f.file === 'src/pay.ts');
  assert.equal(imports.length, 1);
  assert.match(imports[0].detail, /import site/);
});

test('sdk: broken manifest does not throw', () => {
  assert.doesNotThrow(() => detectSdk([file('package.json', '{ not json')]));
});

test('graphql: operation, client lib, schema file', () => {
  const findings = detectGraphql([
    file('src/q.ts', 'const data = useQuery({ queryKey: ["u"] });'),
    file('schema.graphql', 'type User { id: ID! }\nquery GetUser { user { id } }'),
  ]);

  assert.ok(findings.some((f) => f.detail === 'GraphQL operation call'));
  const schema = findings.find((f) => f.file === 'schema.graphql');
  assert.equal(schema?.detail, 'schema or operation definition');
});

test('webhook: route, signature check, header', () => {
  const findings = detectWebhook([
    file('src/routes.ts', "app.post('/webhooks/stripe', handler);"),
    file('src/verify.ts', 'stripe.webhooks.constructEvent(body, sig, secret);'),
    file('src/header.ts', "const sig = req.headers['stripe-signature'];"),
  ]);

  assert.equal(findings.length, 3);
  assert.equal(findings[0].provider, 'Stripe');
  assert.match(findings[0].target ?? '', /webhooks\/stripe/);
  assert.equal(findings[1].detail, 'signature verification');
});

test('webhook: ordinary routes are not webhook findings', () => {
  const findings = detectWebhook([file('src/routes.ts', "app.post('/users', handler);")]);
  assert.equal(findings.length, 0);
});

test('streaming: ws url, eventsource, message handler', () => {
  const findings = detectStreaming([
    file('src/live.ts', "const s = new WebSocket('wss://stream.example.com/v1');"),
    file('src/sse.ts', 'const es = new EventSource("/api/events");'),
  ]);

  assert.equal(findings.length, 2);
  assert.equal(findings[0].detail, 'stream endpoint URL');
  assert.equal(findings[1].detail, 'stream client or message handler');
});

test('rpc: proto definitions and grpc client', () => {
  const findings = detectRpc([
    file('proto/user.proto', 'service UserService {\n  rpc GetUser (Req) returns (Res);\n}'),
    file('src/client.ts', "import { credentials } from '@grpc/grpc-js';"),
  ]);

  assert.equal(findings.length, 2);
  assert.equal(findings[0].detail, 'protobuf service or message definition');
});

test('generated: spec file, generated path, codegen tool', () => {
  const findings = detectGenerated([
    file('openapi.yaml', 'openapi: 3.0.0'),
    file('src/generated/api.ts', 'export const getUsers = () => {};'),
    file('orval.config.ts', "defineConfig({ input: 'openapi.yaml' });"),
  ]);

  assert.equal(findings.length, 3);
  assert.equal(findings[0].pattern, 'spec-file');
  assert.equal(findings[1].pattern, 'generated-client');
});

test('env: reads are classified and attributed', () => {
  const findings = detectEnv([
    file('src/config.ts', [
      'const key = process.env.STRIPE_SECRET_KEY;',
      'const url = import.meta.env.API_BASE_URL;',
      'const port = process.env.PORT;',
    ].join('\n')),
  ]);

  assert.equal(findings.length, 3);
  assert.equal(findings[0].provider, 'Stripe');
  assert.match(findings[0].detail, /credential read/);
  assert.match(findings[1].detail, /endpoint config read/);
  assert.equal(findings[2].provider, null);
});

test('direct http: captures method and path from client calls', () => {
  const findings = detectHttp([
    file('src/api.ts', [
      "axios.get('/v1/users');",
      "await fetch(`/v1/users/${id}`);",
      "const c = ky.post('/v1/charges');",
    ].join('\n')),
  ]);

  assert.equal(findings.length, 3);
  assert.equal(findings[0].target, '/v1/users');
  assert.match(findings[0].detail, /GET/);
  assert.equal(findings[1].target, '/v1/users/:param');
  assert.match(findings[1].detail, /fetch call/);
  assert.equal(findings[2].target, '/v1/charges');
  assert.match(findings[2].detail, /POST/);
});

test('routes: detects server route definitions', () => {
  const findings = detectRoutes([
    file('src/server.ts', [
      "app.get('/users/:id', handler);",
      "router.post('/v1/charges', createCharge);",
      "server.delete('/v1/charges/:id', del);",
      "app.post('/webhooks/stripe', hook);",
    ].join('\n')),
    file('app/api/health/route.ts', "export async function GET() { return Response.json({ ok: true }); }"),
  ]);

  const targets = findings.map((f) => f.target);
  assert.ok(targets.includes('GET /users/:id'));
  assert.ok(targets.includes('POST /v1/charges'));
  assert.ok(targets.includes('DELETE /v1/charges/:id'));
  assert.ok(!targets.includes('POST /webhooks/stripe'));
  assert.ok(targets.includes('GET /api/health'));
  assert.ok(findings.every((f) => f.pattern === 'route'));
});
