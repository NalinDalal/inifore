import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { constantTimeEqual, decryptSecret, encryptSecret, hashToken, hmac } from '../be/src/backend/crypto.ts';
import { createAppJwt, verifyWebhookSignature } from '../be/src/backend/github.ts';
import { expandHomePath, safeRepoPath } from '../be/src/backend/workspaces.ts';

test('crypto: secrets round-trip and tampering fails closed', () => {
  const secret = 'test-secret-value';
  const sealed = encryptSecret(secret, 'gho_example_token');
  assert.match(sealed, /^v1\./);
  assert.ok(!sealed.includes('gho_example_token'));
  assert.equal(decryptSecret(secret, sealed), 'gho_example_token');

  const parts = sealed.split('.');
  const mutated = [parts[0], parts[1], parts[2], `${parts[3].slice(0, -2)}AA`].join('.');
  assert.equal(decryptSecret(secret, mutated), null);
  assert.equal(decryptSecret('a-different-secret', sealed), null);
  assert.equal(decryptSecret(secret, 'not-a-sealed-value'), null);
});

test('crypto: hashes differ from plaintext and comparison is length-safe', () => {
  const token = 'session-token';
  assert.notEqual(hashToken(token), token);
  assert.equal(hashToken(token).length, 64);
  assert.equal(constantTimeEqual('abc', 'abc'), true);
  assert.equal(constantTimeEqual('abc', 'abd'), false);
  assert.equal(constantTimeEqual('abc', 'abcd'), false);
  assert.equal(hmac('key', 'value'), createHmac('sha256', 'key').update('value').digest('hex'));
});

test('github: webhook signature accepts only the matching body', () => {
  const secret = 'webhook-secret';
  const body = Buffer.from(JSON.stringify({ action: 'opened' }), 'utf8');
  const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  assert.equal(verifyWebhookSignature(secret, body, signature), true);
  assert.equal(verifyWebhookSignature(secret, Buffer.from('{"action":"closed"}'), signature), false);
  assert.equal(verifyWebhookSignature(secret, body, 'sha256=deadbeef'), false);
  assert.equal(verifyWebhookSignature(secret, body, undefined), false);
  assert.equal(verifyWebhookSignature(secret, body, 'sha1=abc'), false);
});

test('github: app JWT carries the app id, expiry and an RS256 signature', () => {
  const pem = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  const jwt = createAppJwt('12345', pem, 1_700_000_000);
  const [header, payload, signature] = jwt.split('.');
  const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
  assert.deepEqual(decodedHeader, { alg: 'RS256', typ: 'JWT' });
  const decodedPayload = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  assert.equal(decodedPayload.iss, '12345');
  assert.equal(decodedPayload.exp, 1_700_000_000 + 540);
  assert.equal(decodedPayload.iat, 1_700_000_000 - 60);
  assert.ok(signature.length > 0);
});

test('workspaces: expandHomePath accepts ~ paths without touching other paths', () => {
  assert.equal(expandHomePath('~', '/Users/dad'), '/Users/dad');
  assert.equal(expandHomePath('~/projects/app', '/Users/dad'), '/Users/dad/projects/app');
  assert.equal(expandHomePath('  ~/projects/app  ', '/Users/dad'), '/Users/dad/projects/app');
  assert.equal(expandHomePath('/tmp/app', '/Users/dad'), '/tmp/app');
  assert.equal(expandHomePath('../relative', '/Users/dad'), '../relative');
  assert.equal(expandHomePath('', '/Users/dad'), '');
});

test('workspaces: safeRepoPath refuses traversal, absolute paths and .git', () => {
  const root = '/srv/workspace';
  assert.equal(safeRepoPath(root, 'src/index.ts'), '/srv/workspace/src/index.ts');
  assert.equal(safeRepoPath(root, '../outside.ts'), null);
  assert.equal(safeRepoPath(root, '/etc/passwd'), null);
  assert.equal(safeRepoPath(root, ''), null);
  assert.equal(safeRepoPath(root, '.git/config'), null);
  assert.equal(safeRepoPath(root, 'nested/.git/config'), null);
  assert.equal(safeRepoPath(root, 'src/../../escape'), null);
});

test('workspaces: safeRepoPath stays inside a real temporary root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inifore-paths-'));
  try {
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
    assert.equal(safeRepoPath(root, 'src/a.ts'), join(root, 'src', 'a.ts'));
    assert.equal(safeRepoPath(root, 'src/../../etc/passwd'), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
