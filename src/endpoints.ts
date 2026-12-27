#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { scan } from './scan.ts';
import { loadInventory } from './store.ts';
import { normalizeIntegrations } from './inventory.ts';
import type { Finding, Inventory } from './types.ts';

interface EndpointGroup {
  key: string;
  target: string;
  provider: string;
  pattern: string;
  confidence: 'definite' | 'probable' | 'unresolved';
  locations: Array<{ file: string; line: number; snippet: string; detail: string; confidence: 'definite' | 'probable' | 'unresolved' }>;
}

function takeFlag(argv: readonly string[], name: string): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}` || arg === `-${name[0]}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) { value = arg.slice(name.length + 3); continue; }
    rest.push(arg);
  }
  return { value, rest };
}

function matches(f: Finding, needle: string): boolean {
  const hay = `${f.provider ?? ''} ${f.target ?? ''} ${f.pattern} ${f.file} ${f.snippet} ${f.detail}`.toLowerCase();
  return hay.includes(needle);
}

function isApiFinding(f: Finding): boolean {
  return f.pattern === 'direct-http'
    || f.pattern === 'route'
    || f.pattern === 'graphql'
    || f.pattern === 'rpc'
    || f.pattern === 'webhook'
    || f.pattern === 'streaming'
    || f.pattern === 'sdk'
    || f.pattern === 'generated-client'
    || f.pattern === 'spec-file'
    || f.pattern === 'env-var';
}

function groupKey(f: Finding): string {
  return `${f.pattern}::${f.provider ?? ''}::${f.target ?? '(unknown target)'}`;
}

function rankConfidence(value: 'definite' | 'probable' | 'unresolved'): number {
  if (value === 'definite') return 3;
  if (value === 'probable') return 2;
  return 1;
}

function groupFindings(findings: readonly Finding[]): EndpointGroup[] {
  const groups = new Map<string, EndpointGroup>();
  for (const f of findings) {
    const key = groupKey(f);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        target: f.target ?? '(unknown target)',
        provider: f.provider ?? 'unresolved',
        pattern: f.pattern,
        confidence: f.confidence,
        locations: [],
      };
      groups.set(key, group);
    }
    if (rankConfidence(f.confidence) > rankConfidence(group.confidence)) group.confidence = f.confidence;
    const locKey = `${f.file}:${f.line}`;
    if (!group.locations.some((l) => `${l.file}:${l.line}` === locKey)) {
      group.locations.push({ file: f.file, line: f.line, snippet: f.snippet, detail: f.detail, confidence: f.confidence });
    }
  }
  return [...groups.values()].sort((a, b) => {
    const pa = `${a.pattern}:${a.provider}:${a.target}`;
    const pb = `${b.pattern}:${b.provider}:${b.target}`;
    return pa.localeCompare(pb);
  });
}

function render(groups: readonly EndpointGroup[], total: number, scanned: number): string {
  const out: string[] = [];
  const counts = { definite: 0, probable: 0, unresolved: 0 };
  for (const g of groups) counts[g.confidence] += 1;
  out.push(`API map: ${groups.length} endpoint(s), ${total} finding(s), ${scanned} file(s) scanned`);
  out.push(`confidence: definite=${counts.definite} probable=${counts.probable} unresolved=${counts.unresolved}`);
  let current = '';
  for (const g of groups) {
    const header = `${g.pattern} / ${g.provider}`;
    if (header !== current) {
      out.push('');
      out.push(header);
      current = header;
    }
    out.push(`  [${g.confidence}] ${g.target}`);
    for (const loc of g.locations) {
      out.push(`    - ${loc.file}:${loc.line}  ${loc.detail}`);
    }
  }
  return `${out.join('\n')}\n`;
}

async function main(argv: readonly string[]): Promise<number> {
  const q = takeFlag(argv, 'query');
  const outFlag = takeFlag(argv, 'out');
  const query = (q.value ?? '').trim();
  const rest = outFlag.rest;
  const pos = rest.filter((a) => !a.startsWith('--'));
  const repo = resolve(pos[0] ?? '.');
  const useInventory = rest.includes('--inventory');

  let inventory: Inventory | null = null;
  if (useInventory) {
    inventory = await loadInventory(repo);
    if (!inventory) {
      console.error(`no inventory found at ${repo}/.driftlock/inventory.json (run: inifore scan ${repo} --out .driftlock)`);
      return 2;
    }
  } else {
    inventory = await scan(repo);
  }

  const needle = query.toLowerCase();
  const base = inventory.findings.filter(isApiFinding);
  const findings = needle ? base.filter((f) => matches(f, needle)) : base;
  const groups = groupFindings(findings);
  const integrations = (inventory.integrations ?? normalizeIntegrations(inventory.findings)).filter((i) => !needle || `${i.provider} ${i.target ?? ''} ${i.type} ${i.host ?? ''}`.toLowerCase().includes(needle));

  if (outFlag.value) {
    const outDir = resolve(outFlag.value);
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'endpoints.json'), `${JSON.stringify({ repo, query, total: findings.length, groups, integrations }, null, 2)}\n`, 'utf8');
    await writeFile(join(outDir, 'endpoints.md'), render(groups, findings.length, inventory.filesScanned), 'utf8');
    console.log(`wrote ${join(outDir, 'endpoints.json')}`);
    console.log(`wrote ${join(outDir, 'endpoints.md')}`);
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ repo, query, total: findings.length, groups, integrations }, null, 2));
    return 0;
  }

  if (query) console.log(`endpoints matching "${query}" (${findings.length}/${base.length})\n`);
  console.log(render(groups, findings.length, inventory.filesScanned));
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
