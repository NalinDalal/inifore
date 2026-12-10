import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SourceFile } from '../src/types.ts';
import { captureContracts, providerImports } from '../src/contract/capture.ts';

function file(path: string, content: string): SourceFile {
  return { path, content, lines: content.split('\n') };
}

test('capture: response binding, destructure, and property access', () => {
  const source = file('src/customers.ts', [
    "const res = await fetch('https://api.stripe.com/v1/customers');",
    'const data = await res.json();',
    'const { id, email } = data;',
    'console.log(data.account_status);',
  ].join('\n'));

  const contracts = captureContracts(source, []);
  assert.equal(contracts.length, 1);

  const contract = contracts[0];
  assert.equal(contract.line, 2);
  assert.equal(contract.source, 'destructure');
  assert.equal(contract.provider, 'Stripe');
  assert.match(contract.target ?? '', /stripe\.com/);

  const paths = contract.fields.map((field) => field.path);
  assert.deepEqual(paths, ['id', 'email', 'account_status']);
});

test('capture: chained property reads keep their depth', () => {
  const source = file('src/user.ts', [
    'const body = await response.json();',
    'body.user.profile.email;',
    'body.user.getName();',
    'body.length;',
  ].join('\n'));

  const contracts = captureContracts(source, []);
  const paths = contracts[0].fields.map((field) => field.path);
  assert.deepEqual(paths, ['user.profile.email', 'user']);
});

test('capture: internal awaits are not API contracts', () => {
  const source = file('src/db.ts', [
    'const user = await db.user.findUnique({ where: { id } });',
    'const rows = await query(sql);',
  ].join('\n'));

  assert.deepEqual(captureContracts(source, []), []);
});

test('capture: sdk calls bind when the provider package is imported', () => {
  const source = file('src/pay.ts', [
    "import Stripe from 'stripe';",
    "const intent = await stripe.paymentIntents.retrieve('pi_123');",
    'intent.amount;',
    'const local = await store.read(key);',
    'local.value;',
  ].join('\n'));

  const contracts = captureContracts(source, ['stripe']);
  assert.equal(contracts.length, 1);
  assert.equal(contracts[0].provider, 'Stripe');
  assert.deepEqual(contracts[0].fields.map((field) => field.path), ['amount']);
});

test('capture: zod schemas record nested fields with types', () => {
  const source = file('src/schemas.ts', [
    "const base = 'https://api.stripe.com/v1/customers';",
    'const customer = z.object({',
    '  id: z.string(),',
    '  email: z.string().email(),',
    '  age: z.number(),',
    '  address: z.object({',
    '    city: z.string(),',
    '  }),',
    '  tags: z.array(z.string()),',
    '});',
  ].join('\n'));

  const contracts = captureContracts(source, []);
  const zod = contracts.find((contract) => contract.source === 'zod');
  assert.ok(zod);
  assert.equal(zod.line, 2);
  assert.equal(zod.provider, 'Stripe');

  const byPath = new Map(zod.fields.map((field) => [field.path, field]));
  assert.equal(byPath.get('id')?.type, 'string');
  assert.equal(byPath.get('email')?.type, 'string');
  assert.equal(byPath.get('age')?.type, 'number');
  assert.equal(byPath.get('address')?.type, 'object');
  assert.equal(byPath.get('address.city')?.type, 'string');
  assert.equal(byPath.get('tags')?.type, 'array');
});

test('providerImports only keeps known provider packages', () => {
  const source = file('src/app.ts', [
    "import Stripe from 'stripe';",
    "import axios from 'axios';",
    "import { z } from 'zod';",
    "import { createClient } from '@supabase/supabase-js';",
  ].join('\n'));

  assert.deepEqual(providerImports(source), ['stripe', '@supabase/supabase-js']);
});

test('capture: parenthesised await with a type assertion still binds', () => {
  const source = file('src/api.ts', [
    'const data = (await res.json()) as { detail?: unknown };',
    'data.detail;',
    'const typed: Payload = await response.json();',
    'typed.items[0].name;',
  ].join('\n'));

  const contracts = captureContracts(source, []);
  assert.equal(contracts.length, 2);
  assert.deepEqual(contracts[0].fields.map((field) => field.path), ['detail']);
  assert.deepEqual(contracts[1].fields.map((field) => field.path), ['items[0].name']);
});

test('capture: python bindings read dict fields with brackets and get', () => {
  const source = file('backend/chat.py', [
    "base = 'https://api.openai.com/v1/chat'",
    'response = requests.post(url, headers=headers)',
    'data = response.json()',
    'print(data["choices"][0]["message"]["content"])',
    'model = data.get("model")',
    'data.keys()',
    'print(data["usage"]["total_tokens"])',
  ].join('\n'));

  const contracts = captureContracts(source, []);
  assert.equal(contracts.length, 1);

  const contract = contracts[0];
  assert.equal(contract.line, 3);
  assert.equal(contract.provider, 'OpenAI');
  assert.deepEqual(contract.fields.map((field) => field.path), [
    'choices.0.message.content',
    'model',
    'usage.total_tokens',
  ]);
});

test('capture: python internal reads are not contracts', () => {
  const source = file('backend/parse.py', [
    'row = load_record(source)',
    'value = row["id"]',
  ].join('\n'));

  assert.deepEqual(captureContracts(source, []), []);
});
