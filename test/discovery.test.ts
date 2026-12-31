import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverRepository, detectApiVersionFromFiles, detectSdksFromPackageJson } from '../be/src/backend/discovery.ts';
import type { SourceFile } from '../src/types.ts';

test('detects Stripe SDK version and pinned apiVersion from code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({
      dependencies: { stripe: '^14.25.0' },
    }));
    await writeFile(join(dir, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: { '': { dependencies: { stripe: '^14.25.0' } }, 'node_modules/stripe': { version: '14.25.0' } },
    }));
    const files: SourceFile[] = [{
      path: 'src/billing.ts',
      content: "import Stripe from 'stripe';\nconst stripe = new Stripe(process.env.KEY!, { apiVersion: '2023-10-16' });\nawait stripe.customers.retrieve(id);\n",
      lines: ["import Stripe from 'stripe';", "const stripe = new Stripe(process.env.KEY!, { apiVersion: '2023-10-16' });", "await stripe.customers.retrieve(id);"],
    }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Stripe'] });
    assert.equal(result.providers[0]?.name, 'Stripe');
    assert.equal(result.sdks.find((s) => s.provider === 'Stripe')?.version, '14.25.0');
    const ver = result.apiVersions.find((v) => v.provider === 'Stripe' && v.version === '2023-10-16');
    assert.ok(ver, 'pinned apiVersion inferred');
    assert.equal(ver?.confidence, 'high');
    const selected = result.selected.find((s) => s.provider === 'Stripe' && s.kind === 'spec');
    assert.ok(selected, 'stripe spec selected');
    assert.equal(selected?.resolution, 'pinned');
    assert.equal(selected?.version, '2023-10-16');
    assert.match(selected?.reason ?? '', /2023-10-16/);
    assert.ok(selected?.evidence.length && selected.evidence.length > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stripe floating selection is explicit (no silent latest)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { stripe: '^14.0.0' } }));
    const files: SourceFile[] = [{
      path: 'src/billing.ts',
      content: "import Stripe from 'stripe';\nnew Stripe(key);\n",
      lines: ["import Stripe from 'stripe';", "new Stripe(key);"],
    }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Stripe'] });
    const selected = result.selected.find((s) => s.provider === 'Stripe' && s.kind === 'spec');
    assert.ok(selected);
    assert.equal(selected?.resolution, 'floating');
    assert.match(selected?.reason ?? '', /floating|no explicit/i);
    assert.ok(result.warnings.some((w) => /floating|pin/i.test(w)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conflicting Stripe API versions are ambiguous and not auto-selected', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { stripe: '^14.0.0' } }));
    const files: SourceFile[] = [
      { path: 'a.ts', content: "apiVersion: '2023-10-16'", lines: ["apiVersion: '2023-10-16'"] },
      { path: 'b.ts', content: "apiVersion: '2024-06-20'", lines: ["apiVersion: '2024-06-20'"] },
    ];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Stripe'] });
    assert.equal(result.selected.filter((s) => s.provider === 'Stripe' && s.kind === 'spec').length, 0);
    assert.ok(result.unresolved.some((u) => u.provider === 'Stripe' && /conflict/i.test(u.reason)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('local OpenAPI spec is preferred over registry guessing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { stripe: '^14.0.0' } }));
    await mkdir(join(dir, 'specs'), { recursive: true });
    await writeFile(join(dir, 'specs', 'openapi.json'), JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Stripe-like local contract', version: '2023-10-16' },
      paths: {},
    }));
    const files: SourceFile[] = [{ path: 'src/a.ts', content: "import Stripe from 'stripe'", lines: ["import Stripe from 'stripe'"] }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Stripe'] });
    const selected = result.selected.find((s) => s.kind === 'spec');
    assert.ok(selected);
    assert.equal(selected?.origin, 'local');
    assert.match(selected?.url ?? '', /^file:\/\//);
    assert.equal(selected?.provider, 'Stripe');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('declared config source wins and is recorded as declared', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    const files: SourceFile[] = [];
    const result = await discoverRepository({
      workspace: dir,
      files,
      detectedProviderNames: ['Stripe'],
      declaredSources: [{ provider: 'Stripe', kind: 'spec', label: 'pinned', url: 'https://example.test/stripe.json' }],
    });
    assert.equal(result.selected.length, 1);
    assert.equal(result.selected[0].origin, 'declared');
    assert.equal(result.selected[0].resolution, 'pinned');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('detectApiVersionFromFiles finds Stripe-Version header', () => {
  const files: SourceFile[] = [{
    path: 'src/client.ts', content: "'Stripe-Version': '2024-06-20'",
    lines: ["headers: { 'Stripe-Version': '2024-06-20' }"],
  }];
  const versions = detectApiVersionFromFiles(files);
  assert.ok(versions.some((v) => v.provider === 'Stripe' && v.version === '2024-06-20'));
});

test('detectSdksFromPackageJson finds supported providers', () => {
  const sdks = detectSdksFromPackageJson(JSON.stringify({ dependencies: { '@octokit/rest': '^20.0.0', stripe: '^14.0.0' } }), 'package.json');
  assert.ok(sdks.some((s) => s.provider === 'GitHub' && s.packageName === '@octokit/rest'));
  assert.ok(sdks.some((s) => s.provider === 'Stripe'));
});

test('GitHub SDK resolves to canonical spec with explicit floating provenance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@octokit/rest': '^20.1.0' } }));
    const files: SourceFile[] = [{ path: 'src/gh.ts', content: "import { Octokit } from '@octokit/rest';", lines: ["import { Octokit } from '@octokit/rest';"] }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['GitHub'] });
    const spec = result.selected.find((s) => s.provider === 'GitHub' && s.kind === 'spec');
    assert.ok(spec);
    assert.equal(spec?.resolution, 'floating');
    assert.match(spec?.url ?? '', /github\/rest-api-description/);
    assert.match(spec?.reason ?? '', /floating|no explicit version/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('GitHub with X-GitHub-Api-Version pinned is marked pinned', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'octokit': '^4.0.0' } }));
    const files: SourceFile[] = [
      { path: 'src/gh.ts', content: "const h = { 'X-GitHub-Api-Version': '2022-11-28' }", lines: ["const h = { 'X-GitHub-Api-Version': '2022-11-28' }"] },
    ];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['GitHub'] });
    const spec = result.selected.find((s) => s.provider === 'GitHub' && s.kind === 'spec');
    assert.ok(spec);
    assert.equal(spec?.resolution, 'pinned');
    assert.equal(spec?.version, '2022-11-28');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Slack without a machine-readable spec falls back to its changelog', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@slack/web-api': '^7.0.0' } }));
    const files: SourceFile[] = [{
      path: 'src/slack.ts',
      content: "import { WebClient } from '@slack/web-api';",
      lines: ["import { WebClient } from '@slack/web-api';"],
    }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Slack'] });
    const slack = result.selected.find((candidate) => candidate.provider === 'Slack');
    assert.ok(slack, 'Slack must still have a monitored source');
    assert.equal(slack.kind, 'changelog');
    assert.match(slack.url, /api\.slack\.com\/changelog/);
    assert.equal(slack.resolution, 'floating');
    assert.equal(result.unresolved.some((item) => item.provider === 'Slack'), false);
    assert.ok(result.warnings.some((warning) => /Slack has no machine-readable spec/.test(warning)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('declared non-spec sources count and are marked floating', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    const result = await discoverRepository({
      workspace: dir,
      files: [],
      detectedProviderNames: ['Slack'],
      declaredSources: [{
        provider: 'Slack',
        kind: 'changelog',
        label: 'team changelog',
        url: 'https://status.partner-xyz.com/slack/changelog.rss',
      }],
    });
    assert.equal(result.selected.length, 1);
    assert.equal(result.selected[0].kind, 'changelog');
    assert.equal(result.selected[0].origin, 'declared');
    assert.equal(result.selected[0].resolution, 'floating');
    assert.equal(result.selected[0].confidence, 'high');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unknown providers are surfaced as unresolved with an actionable reason', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    const result = await discoverRepository({
      workspace: dir,
      files: [],
      detectedProviderNames: ['api.partner-xyz.com'],
    });
    assert.ok(result.providers.some((provider) => provider.name === 'api.partner-xyz.com'));
    const unresolved = result.unresolved.find((item) => item.provider === 'api.partner-xyz.com');
    assert.ok(unresolved);
    assert.match(unresolved.reason, /No provider mapping or contract source is known/);
    assert.match(unresolved.reason, /\.iniforerc\.json/);
    assert.equal(result.selected.some((candidate) => candidate.provider === 'api.partner-xyz.com'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stripe selection carries changelog announcement context alongside the spec', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dl-disc-'));
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { stripe: '^14.0.0' } }));
    const files: SourceFile[] = [{
      path: 'src/stripe.ts',
      content: "apiVersion: '2023-10-16'",
      lines: ["apiVersion: '2023-10-16'"],
    }];
    const result = await discoverRepository({ workspace: dir, files, detectedProviderNames: ['Stripe'] });
    const kinds = result.selected.filter((candidate) => candidate.provider === 'Stripe').map((candidate) => candidate.kind);
    assert.deepEqual(kinds.sort(), ['changelog', 'spec']);
    const changelog = result.selected.find((candidate) => candidate.kind === 'changelog');
    assert.equal(changelog?.resolution, 'floating');
    assert.equal(changelog?.confidence, 'low');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
