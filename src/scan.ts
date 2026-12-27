import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import type {
  Finding,
  Inventory,
  Pattern,
  ProviderUsage,
  RepoState,
  ScanOptions,
} from './types.ts';
import { walk } from './walk.ts';
import { metaFor } from './providers.ts';
import { resolveFindings } from './resolve.ts';
import { normalizeIntegrations } from './inventory.ts';
import {
  detectConfigSignals,
  detectEnv,
  detectGenerated,
  detectGraphql,
  detectHttp,
  detectRoutes,
  detectRpc,
  detectSdk,
  detectStreaming,
  detectWebhook,
} from './detectors/index.ts';

const run = promisify(execFile);

const DETECTORS: { pattern: Pattern; run: typeof detectHttp }[] = [
  { pattern: 'direct-http', run: detectHttp },
  { pattern: 'sdk', run: detectSdk },
  { pattern: 'graphql', run: detectGraphql },
  { pattern: 'webhook', run: detectWebhook },
  { pattern: 'streaming', run: detectStreaming },
  { pattern: 'rpc', run: detectRpc },
  { pattern: 'generated-client', run: detectGenerated },
  { pattern: 'env-var', run: detectEnv },
  { pattern: 'route', run: detectRoutes },
  { pattern: 'env-var', run: detectConfigSignals },
];

/**
 * Runs every detector over a repo and returns the inventory: what APIs the
 * code touches, where, and what state the repo was in when we looked.
 */
export async function scan(
  root: string,
  options: ScanOptions = {},
): Promise<Inventory> {
  const files = await walk(root, options);
  const findings = resolveFindings(files, DETECTORS.flatMap(({ run }) => run(files)));

  return {
    repo: root,
    scannedAt: new Date().toISOString(),
    state: await readRepoState(root),
    filesScanned: files.length,
    providers: groupByProvider(findings),
    findings,
    counts: countByPattern(findings),
    integrations: normalizeIntegrations(findings),
  };
}

export async function readRepoState(root: string): Promise<RepoState> {
  try {
    const head = await git(root, 'rev-parse', 'HEAD');
    const branch = await git(root, 'branch', '--show-current');
    const status = await git(root, 'status', '--porcelain');
    return { head, branch: branch || null, dirty: status.length > 0 };
  } catch {
    return { head: null, branch: null, dirty: null };
  }
}

async function git(root: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', root, ...args]);
  return stdout.trim();
}

interface ProviderAttribution {
  name: string;
  recognized: boolean;
}

/**
 * Third-party APIs are never silently dropped: a finding with no known
 * provider is surfaced under its external host or SDK package name, marked
 * unrecognized so the report asks for a mapping instead of hiding it.
 */
function attributionOf(finding: Finding): ProviderAttribution | null {
  if (finding.provider) return { name: finding.provider, recognized: true };
  if (finding.pattern === 'direct-http' && finding.target) {
    const host = externalHost(finding.target);
    if (host) return { name: host, recognized: false };
    return null;
  }
  if (finding.pattern === 'sdk' && finding.target) {
    return { name: finding.target, recognized: false };
  }
  return null;
}

function externalHost(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host.includes('.')) return null;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.test') || host.endsWith('.example')) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  return host;
}

function groupByProvider(findings: readonly Finding[]): ProviderUsage[] {
  const groups = new Map<string, ProviderUsage>();

  for (const finding of findings) {
    const attribution = attributionOf(finding);
    if (!attribution) continue;
    const key = attribution.recognized
      ? `known:${attribution.name}`
      : `unknown:${attribution.name.toLowerCase()}`;
    let group = groups.get(key);
    if (!group) {
      const meta = attribution.recognized ? metaFor(attribution.name) : null;
      group = {
        name: attribution.name,
        recognized: attribution.recognized,
        changelog: meta?.changelog || null,
        spec: meta?.spec || null,
        patterns: [],
        findings: [],
      };
      groups.set(key, group);
    }
    group.findings.push(finding);
    if (!group.patterns.includes(finding.pattern)) {
      group.patterns.push(finding.pattern);
    }
  }

  return [...groups.values()].sort((a, b) => {
    if (a.recognized !== b.recognized) return a.recognized ? -1 : 1;
    return b.findings.length - a.findings.length;
  });
}

function countByPattern(findings: readonly Finding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const finding of findings) {
    counts[finding.pattern] = (counts[finding.pattern] ?? 0) + 1;
  }
  return counts;
}

/** Default output location, kept out of git. */
export function defaultOutDir(root: string): string {
  return join(root, '.driftlock');
}
