/**
 * Automatic provider/contract discovery.
 *
 * Evidence-based: manifests/lockfiles/imports/client init/call sites/local
 * specs drive selection. A detected provider is not a resolved contract.
 * Nothing is selected silently when the version is ambiguous.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { SourceFile } from '../types.ts';
import { matchPackage } from '../providers.ts';
import { providerImports } from '../contract/capture.ts';
import { listRegistry } from '../observer/registry.ts';
import type { DeclaredSource } from './repoSources.ts';

export type Confidence = 'high' | 'medium' | 'low';
export type Resolution = 'exact' | 'pinned' | 'floating' | 'ambiguous' | 'unresolved';

export interface DiscoveryEvidence {
  kind: 'manifest' | 'lockfile' | 'import' | 'client-init' | 'api-call' | 'webhook' | 'local-spec' | 'config' | 'env' | 'heuristic';
  detail: string;
  file?: string;
  line?: number;
}

export interface DetectedProvider {
  name: string;
  confidence: Confidence;
  evidence: DiscoveryEvidence[];
}

export interface DetectedSdk {
  provider: string;
  packageName: string;
  version: string | null;
  manifest: string;
  evidence: DiscoveryEvidence[];
}

export interface ApiVersionInference {
  provider: string;
  version: string | null;
  source: string;
  confidence: Confidence;
  evidence: DiscoveryEvidence[];
}

export interface ContractCandidate {
  provider: string;
  kind: 'spec' | 'changelog' | 'docs' | 'release';
  label: string;
  url: string;
  origin: 'local' | 'declared' | 'registry' | 'inferred';
  version: string | null;
  resolution: Resolution;
  confidence: Confidence;
  reason: string;
  evidence: DiscoveryEvidence[];
}

export interface DiscoveryResult {
  providers: DetectedProvider[];
  sdks: DetectedSdk[];
  apiVersions: ApiVersionInference[];
  localContracts: ContractCandidate[];
  selected: ContractCandidate[];
  unresolved: Array<{ provider: string; reason: string; evidence: DiscoveryEvidence[] }>;
  warnings: string[];
}

interface ManifestDep {
  name: string;
  version: string;
  manifest: string;
}

const STRIPE_PKGS = new Set(['stripe', 'stripe-node']);
const GITHUB_PKGS = new Set(['@octokit/rest', '@octokit/core', 'octokit', '@octokit/action', 'github']);
const SLACK_PKGS = new Set(['@slack/web-api', '@slack/bolt', '@slack/events-api']);

const PROVIDER_BY_PKG: Record<string, string> = {
  stripe: 'Stripe', 'stripe-node': 'Stripe',
  '@octokit/rest': 'GitHub', '@octokit/core': 'GitHub', octokit: 'GitHub', '@octokit/action': 'GitHub',
  '@slack/web-api': 'Slack', '@slack/bolt': 'Slack', '@slack/events-api': 'Slack',
};

const LOCAL_SPEC_NAMES = [
  'openapi.json', 'openapi.yaml', 'openapi.yml',
  'swagger.json', 'swagger.yaml', 'swagger.yml',
  'spec.json', 'spec.yaml', 'spec.yml',
  'api.openapi.json', 'api.openapi.yaml',
];

const SPEC_EXT = /\.(json|ya?ml)$/i;

async function readText(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); } catch { return null; }
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function pushEvidence(list: DiscoveryEvidence[], ev: DiscoveryEvidence): void {
  if (list.some((e) => e.kind === ev.kind && e.detail === ev.detail && e.file === ev.file && e.line === ev.line)) return;
  list.push(ev);
}

export function detectSdksFromPackageJson(text: string, manifest = 'package.json'): DetectedSdk[] {
  const parsed = asRecord(parseJson(text));
  if (!parsed) return [];
  const out: DetectedSdk[] = [];
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = asRecord(parsed[field]);
    if (!deps) continue;
    for (const [name, ver] of Object.entries(deps)) {
      const provider = PROVIDER_BY_PKG[name];
      if (!provider || typeof ver !== 'string') continue;
      out.push({
        provider,
        packageName: name,
        version: ver,
        manifest,
        evidence: [{ kind: 'manifest', detail: `${field} contains ${name}@${ver}`, file: manifest }],
      });
    }
  }
  return dedupeSdks(out);
}

function dedupeSdks(sdks: DetectedSdk[]): DetectedSdk[] {
  const map = new Map<string, DetectedSdk>();
  for (const sdk of sdks) {
    const key = `${sdk.provider}::${sdk.packageName}::${sdk.manifest}`;
    const existing = map.get(key);
    if (!existing) { map.set(key, sdk); continue; }
    for (const e of sdk.evidence) pushEvidence(existing.evidence, e);
    if (!existing.version && sdk.version) existing.version = sdk.version;
  }
  return [...map.values()];
}

export function detectSdksFromLockfile(text: string, lockfile: string): DetectedSdk[] {
  const out: DetectedSdk[] = [];
  // package-lock.json v2/v3
  const parsed = asRecord(parseJson(text));
  if (parsed) {
    const packages = asRecord(parsed.packages);
    if (packages) {
      for (const [key, val] of Object.entries(packages)) {
        const rec = asRecord(val);
        if (!rec) continue;
        const name = (typeof rec.name === 'string' ? rec.name : key.replace(/^node_modules\//, '')).trim();
        const provider = PROVIDER_BY_PKG[name];
        const version = typeof rec.version === 'string' ? rec.version : null;
        if (provider && version) {
          out.push({ provider, packageName: name, version, manifest: lockfile, evidence: [{ kind: 'lockfile', detail: `${name}@${version} resolved`, file: lockfile }] });
        }
      }
    }
    // v1 dependencies
    const deps = asRecord(parsed.dependencies);
    if (deps) collectLockDeps(deps, lockfile, out);
  } else {
    // yarn.lock / pnpm-lock.yaml / bun.lockb text-ish: simple pattern
    for (const line of text.split('\n')) {
      const m = /^\s*"?(@?[^@\s"]+)@[^":]*"?:\s*$/.exec(line) || /name:\s*['"]?(@?[^'"\s]+)['"]?/.exec(line);
      if (!m) continue;
      const name = m[1];
      const provider = PROVIDER_BY_PKG[name];
      if (!provider) continue;
      // look ahead for version
      // handled below
    }
    // simple "stripe@npm:..." / version: "14.25.0" patterns
    const pkgMatches = text.matchAll(/(?:^|\s|")(@?slack\/web-api|@?slack\/bolt|@octokit\/rest|@octokit\/core|octokit|stripe)@[^"\s]*:?\s*$/gm);
    for (const m of pkgMatches) {
      const name = m[1];
      const provider = PROVIDER_BY_PKG[name];
      if (provider) out.push({ provider, packageName: name, version: null, manifest: lockfile, evidence: [{ kind: 'lockfile', detail: `${name} referenced`, file: lockfile }] });
    }
    const verBlocks = text.matchAll(/(?:name|package):\s*['"]?(@?[\w./@-]+)['"]?[\s\S]{0,120}?version:\s*['"]?([0-9][^'"\s]*)/gm);
    for (const m of verBlocks) {
      const name = m[1];
      const provider = PROVIDER_BY_PKG[name];
      if (provider) out.push({ provider, packageName: name, version: m[2], manifest: lockfile, evidence: [{ kind: 'lockfile', detail: `${name}@${m[2]} resolved`, file: lockfile }] });
    }
  }
  return dedupeSdks(out);
}

function collectLockDeps(deps: Record<string, unknown>, lockfile: string, out: DetectedSdk[]): void {
  for (const [name, val] of Object.entries(deps)) {
    const rec = asRecord(val);
    if (!rec) continue;
    const provider = PROVIDER_BY_PKG[name];
    const version = typeof rec.version === 'string' ? rec.version : null;
    if (provider && version) out.push({ provider, packageName: name, version, manifest: lockfile, evidence: [{ kind: 'lockfile', detail: `${name}@${version} resolved`, file: lockfile }] });
    const nested = asRecord(rec.dependencies);
    if (nested) collectLockDeps(nested, lockfile, out);
  }
}

export function detectApiVersionFromFiles(files: readonly SourceFile[]): ApiVersionInference[] {
  const out: ApiVersionInference[] = [];
  for (const file of files) {
    for (let i = 0; i < file.lines.length; i++) {
      const line = file.lines[i];
      const lineNo = i + 1;
      // Stripe: apiVersion: '2024-06-20' / "apiVersion": "2024-06-20"
      const stripeApi = line.match(/\bapiVersion\s*[:=]\s*['"]([0-9]{4}-[0-9]{2}-[0-9]{2}(?:\.[a-z]+)?)['"]/);
      if (stripeApi) {
        out.push({ provider: 'Stripe', version: stripeApi[1], source: 'code', confidence: 'high', evidence: [{ kind: 'client-init', detail: `apiVersion set to ${stripeApi[1]}`, file: file.path, line: lineNo }] });
      }
      // Stripe: Stripe-Version header
      const stripeHeader = line.match(/['"]Stripe-Version['"]\s*[:=]\s*['"]([0-9]{4}-[0-9]{2}-[0-9]{2}(?:\.[a-z]+)?)['"]/);
      if (stripeHeader) {
        out.push({ provider: 'Stripe', version: stripeHeader[1], source: 'code', confidence: 'high', evidence: [{ kind: 'config', detail: `Stripe-Version header ${stripeHeader[1]}`, file: file.path, line: lineNo }] });
      }
      // Stripe python: stripe.api_version = "..."
      const stripePy = line.match(/\bstripe\.api_version\s*=\s*['"]([0-9]{4}-[0-9]{2}-[0-9]{2}(?:\.[a-z]+)?)['"]/);
      if (stripePy) {
        out.push({ provider: 'Stripe', version: stripePy[1], source: 'code', confidence: 'high', evidence: [{ kind: 'client-init', detail: `stripe.api_version = ${stripePy[1]}`, file: file.path, line: lineNo }] });
      }
      // GitHub: apiVersion / X-GitHub-Api-Version
      const ghVer = line.match(/['"]X-GitHub-Api-Version['"]\s*[:=]\s*['"]([0-9]{4}-[0-9]{2}-[0-9]{2})['"]/);
      if (ghVer) {
        out.push({ provider: 'GitHub', version: ghVer[1], source: 'code', confidence: 'high', evidence: [{ kind: 'config', detail: `X-GitHub-Api-Version ${ghVer[1]}`, file: file.path, line: lineNo }] });
      }
      // env reference (evidence only, not a resolved version)
      const envStripe = line.match(/\b(STRIPE_API_VERSION)\b/);
      if (envStripe) {
        out.push({ provider: 'Stripe', version: null, source: 'env-reference', confidence: 'low', evidence: [{ kind: 'env', detail: `${envStripe[1]} referenced but value not resolved from code`, file: file.path, line: lineNo }] });
      }
    }
  }
  return dedupeApiVersions(out);
}

function dedupeApiVersions(items: ApiVersionInference[]): ApiVersionInference[] {
  const map = new Map<string, ApiVersionInference>();
  for (const item of items) {
    const key = `${item.provider}::${item.version ?? '__null__'}::${item.source}`;
    const existing = map.get(key);
    if (!existing) { map.set(key, { ...item, evidence: [...item.evidence] }); continue; }
    for (const e of item.evidence) pushEvidence(existing.evidence, e);
    if (confidenceRank(item.confidence) > confidenceRank(existing.confidence)) existing.confidence = item.confidence;
  }
  return [...map.values()];
}

function confidenceRank(c: Confidence): number {
  return c === 'high' ? 3 : c === 'medium' ? 2 : 1;
}

function maxConfidence(values: Confidence[]): Confidence {
  let best: Confidence = 'low';
  for (const v of values) if (confidenceRank(v) > confidenceRank(best)) best = v;
  return best;
}

export function detectProvidersFromSignals(
  sdks: readonly DetectedSdk[],
  files: readonly SourceFile[],
  findingsProviders: readonly string[],
): DetectedProvider[] {
  const map = new Map<string, DetectedProvider>();
  const ensure = (nameRaw: string): DetectedProvider => {
    const name = String(nameRaw);
    const key = name.toLowerCase();
    const existing = map.get(key);
    if (existing) return existing;
    const created: DetectedProvider = { name, confidence: 'low', evidence: [] };
    map.set(key, created);
    return created;
  };

  for (const sdk of sdks) {
    if (!sdk.provider) continue;
    const p = ensure(sdk.provider);
    for (const e of sdk.evidence) pushEvidence(p.evidence, { ...e, detail: `SDK: ${e.detail}` });
  }

  for (const name of findingsProviders) {
    if (typeof name !== 'string' || !name) continue;
    const p = ensure(name);
    pushEvidence(p.evidence, { kind: 'api-call', detail: `API usage/call sites detected for ${name}` });
  }

  for (const file of files) {
    const imports = providerImports(file);
    for (const imp of imports) {
      const provider = matchPackage(imp);
      const providerName = typeof provider === 'string' ? provider : provider?.name;
      if (!providerName) continue;
      const p = ensure(providerName);
      pushEvidence(p.evidence, { kind: 'import', detail: `imports ${imp}`, file: file.path });
    }
  }

  for (const p of map.values()) {
    const kinds = new Set(p.evidence.map((e) => e.kind));
    if (kinds.has('manifest') || kinds.has('lockfile')) p.confidence = 'high';
    else if (kinds.has('import') || kinds.has('api-call')) p.confidence = 'medium';
    else p.confidence = 'low';
  }
  return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export async function findLocalSpecs(workspace: string, maxFiles = 200): Promise<ContractCandidate[]> {
  const out: ContractCandidate[] = [];
  await walkLocalSpecs(workspace, workspace, out, { left: maxFiles });
  return out;
}

async function walkLocalSpecs(root: string, dir: string, out: ContractCandidate[], budget: { left: number }): Promise<void> {
  if (budget.left <= 0) return;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (budget.left <= 0) return;
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.driftlock' || entry.name === 'dist' || entry.name === 'build') continue;
    const full = join(dir, entry.name);
    const rel = relative(root, full);
    if (entry.isDirectory()) {
      await walkLocalSpecs(root, full, out, budget);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SPEC_EXT.test(entry.name)) continue;
    const lower = entry.name.toLowerCase();
    const looksNamed = LOCAL_SPEC_NAMES.includes(lower) || lower.includes('openapi') || lower.includes('swagger');
    if (!looksNamed) continue;
    budget.left -= 1;
    const text = await readText(full);
    if (text === null) continue;
    const info = inspectSpecText(text, rel);
    if (!info) continue;
    out.push({
      provider: info.provider ?? 'unknown',
      kind: 'spec',
      label: `local ${rel}`,
      url: `file://${full}`,
      origin: 'local',
      version: info.version,
      resolution: info.provider ? 'pinned' : 'ambiguous',
      confidence: info.provider ? 'medium' : 'low',
      reason: info.provider
        ? `Local OpenAPI/spec file found in repository (${rel}); provider inferred from spec content.`
        : `Local OpenAPI/spec file found in repository (${rel}) but provider could not be inferred.`,
      evidence: [
        { kind: 'local-spec', detail: `Local spec file: ${rel}`, file: rel },
        ...(info.version ? [{ kind: 'local-spec' as const, detail: `Spec version: ${info.version}`, file: rel }] : []),
        ...(info.title ? [{ kind: 'local-spec' as const, detail: `Spec title: ${info.title}`, file: rel }] : []),
      ],
    });
  }
}

function inspectSpecText(text: string, _rel: string): { provider: string | null; version: string | null; title: string | null } | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  // JSON
  const parsed = asRecord(parseJson(trimmed));
  if (parsed) {
    const isOpenApi = typeof parsed.openapi === 'string' || typeof parsed.swagger === 'string';
    if (!isOpenApi) return null;
    const info = asRecord(parsed.info);
    const title = info && typeof info.title === 'string' ? info.title : null;
    const version = info && typeof info.version === 'string' ? info.version : null;
    return { provider: inferProviderFromSpecText(`${title ?? ''} ${JSON.stringify(parsed).slice(0, 4000)}`), version, title };
  }
  // YAML-ish: look for openapi:/swagger:
  if (!/^\s*(openapi|swagger)\s*:/m.test(trimmed)) return null;
  const titleM = /^\s*title\s*:\s*['"]?([^\n'"]+)/m.exec(trimmed);
  const verM = /^\s*version\s*:\s*['"]?([^\n'"]+)/m.exec(trimmed);
  const title = titleM ? titleM[1].trim() : null;
  const version = verM ? verM[1].trim() : null;
  return { provider: inferProviderFromSpecText(`${title ?? ''}\n${trimmed.slice(0, 4000)}`), version, title };
}

function inferProviderFromSpecText(text: string): string | null {
  const t = text.toLowerCase();
  if (t.includes('stripe')) return 'Stripe';
  if (t.includes('github') && (t.includes('octokit') || t.includes('api.github.com') || t.includes('repos/{owner}'))) return 'GitHub';
  if (t.includes('slack') && (t.includes('slack.com/api') || t.includes('chat.postmessage'))) return 'Slack';
  return null;
}

function registryCandidates(provider: string): ContractCandidate[] {
  const entry = listRegistry().find((e) => e.name.toLowerCase() === provider.toLowerCase());
  if (!entry) return [];
  return entry.sources.map((s) => ({
    provider: entry.name,
    kind: s.kind,
    label: s.label,
    url: s.url,
    origin: 'registry' as const,
    version: null,
    resolution: 'floating' as const,
    confidence: 'medium' as const,
    reason: `Known ${entry.name} registry source (${s.label}).`,
    evidence: [{ kind: 'heuristic' as const, detail: `Registry source for ${entry.name}: ${s.url}` }],
  }));
}

function pickStripeSpec(
  sdks: readonly DetectedSdk[],
  versions: readonly ApiVersionInference[],
  allEvidence: readonly DiscoveryEvidence[],
): { selected: ContractCandidate[]; unresolved: Array<{ provider: string; reason: string; evidence: DiscoveryEvidence[] }>; warnings: string[] } {
  const warnings: string[] = [];
  const stripeVersions = versions.filter((v) => v.provider === 'Stripe' && v.version);
  const unique = [...new Set(stripeVersions.map((v) => v.version as string))];
  const reg = registryCandidates('Stripe');
  const spec = reg.find((c) => c.kind === 'spec');
  const changelog = reg.find((c) => c.kind === 'changelog');
  const sdk = sdks.find((s) => s.provider === 'Stripe');
  const announcement: ContractCandidate | null = changelog
    ? { ...changelog, version: null, resolution: 'floating', confidence: 'low', reason: 'Stripe changelog (announcement context).', evidence: [{ kind: 'heuristic', detail: changelog.url }] }
    : null;

  if (unique.length > 1) {
    return {
      selected: [],
      unresolved: [{
        provider: 'Stripe',
        reason: `Conflicting Stripe API versions found (${unique.join(', ')}); refusing to guess contract version.`,
        evidence: stripeVersions.flatMap((v) => v.evidence),
      }],
      warnings: [`Stripe API version conflict: ${unique.join(', ')}`],
    };
  }

  const pinned = unique[0] ?? null;
  const pinnedEvidence = stripeVersions.flatMap((v) => v.evidence);
  if (!spec) {
    return { selected: [], unresolved: [{ provider: 'Stripe', reason: 'No registry spec known for Stripe.', evidence: [...allEvidence] }], warnings: [] };
  }

  if (pinned) {
    // Version is pinned in code. Use the canonical Stripe OpenAPI spec (master)
    // but record the pinned version explicitly and mark as pinned/version-constrained.
    // This is honest: source is canonical; version constraint is evidence-backed.
    const selected: ContractCandidate[] = [{
      ...spec,
      label: `openapi (pinned api version ${pinned})`,
      version: pinned,
      resolution: 'pinned',
      confidence: 'high',
      reason: `Stripe API version ${pinned} is explicitly declared in code; monitoring canonical Stripe OpenAPI spec with pinned-version provenance.`,
      evidence: [
        ...pinnedEvidence,
        ...(sdk ? sdk.evidence : []),
        { kind: 'heuristic', detail: `Canonical Stripe OpenAPI spec: ${spec.url}` },
      ],
    }];
    if (announcement) selected.push(announcement);
    return { selected, unresolved: [], warnings: [] };
  }

  // No explicit api version. We can still monitor the canonical spec, but this
  // is floating/latest - NOT exact. Record that clearly.
  const selected: ContractCandidate[] = [{
    ...spec,
    label: 'openapi (latest, no pinned api version found)',
    version: sdk?.version ?? null,
    resolution: 'floating',
    confidence: 'medium',
    reason: sdk
      ? `Stripe SDK ${sdk.packageName}@${sdk.version ?? 'unknown'} detected but no explicit Stripe API version was found in code/config; monitoring latest canonical Stripe OpenAPI spec (floating). Pin apiVersion for exact version matching.`
      : 'Stripe usage detected but no explicit API version found; monitoring latest canonical Stripe OpenAPI spec (floating).',
    evidence: [
      ...(sdk ? sdk.evidence : []),
      ...allEvidence.filter((e) => e.kind === 'import' || e.kind === 'api-call'),
      { kind: 'heuristic', detail: `Canonical Stripe OpenAPI spec: ${spec.url}` },
    ],
  }];
  warnings.push('Stripe contract is floating (latest spec) because no explicit apiVersion was found; pin apiVersion for version-precise monitoring.');
  if (announcement) selected.push(announcement);
  return { selected, unresolved: [], warnings };
}

function pickGenericSpec(
  provider: string,
  sdks: readonly DetectedSdk[],
  versions: readonly ApiVersionInference[],
  allEvidence: readonly DiscoveryEvidence[],
): { selected: ContractCandidate[]; unresolved: Array<{ provider: string; reason: string; evidence: DiscoveryEvidence[] }>; warnings: string[] } {
  const reg = registryCandidates(provider);
  const spec = reg.find((c) => c.kind === 'spec');
  const changelog = reg.find((c) => c.kind === 'changelog');
  const release = reg.find((c) => c.kind === 'release');
  const docs = reg.find((c) => c.kind === 'docs');
  const pVersions = versions.filter((v) => v.provider === provider && v.version);
  const unique = [...new Set(pVersions.map((v) => v.version as string))];
  if (unique.length > 1) {
    return { selected: [], unresolved: [{ provider, reason: `Conflicting API versions found for ${provider} (${unique.join(', ')}); refusing to guess.`, evidence: pVersions.flatMap((v) => v.evidence) }], warnings: [] };
  }
  const pinned = unique[0] ?? null;
  const warnings: string[] = [];

  if (!spec) {
    // Providers such as Slack have no public machine-readable spec in the
    // registry; still monitor their announcements instead of dropping them.
    const fallback = changelog ?? release ?? docs;
    if (!fallback) {
      return { selected: [], unresolved: [{ provider, reason: `No contract source known for ${provider}.`, evidence: [...allEvidence] }], warnings: [] };
    }
    warnings.push(`${provider} has no machine-readable spec in the registry; monitoring the ${fallback.kind} source for announcements.`);
    return {
      selected: [{
        ...fallback,
        version: null,
        resolution: 'floating',
        confidence: 'medium',
        reason: `${provider} detected; no machine-readable spec in the registry, monitoring the ${fallback.kind} source (floating).`,
        evidence: [...pVersions.flatMap((v) => v.evidence), ...allEvidence.slice(0, 8), { kind: 'heuristic', detail: `Registry ${fallback.kind} source: ${fallback.url}` }],
      }],
      unresolved: [],
      warnings,
    };
  }

  const selected: ContractCandidate[] = [{
    ...spec,
    version: pinned,
    resolution: pinned ? 'pinned' : 'floating',
    confidence: pinned ? 'high' : 'medium',
    reason: pinned
      ? `${provider} version ${pinned} declared; monitoring canonical ${provider} spec.`
      : `${provider} detected; monitoring canonical ${provider} spec (floating, no explicit version pinned).`,
    evidence: [...pVersions.flatMap((v) => v.evidence), ...allEvidence.slice(0, 8)],
  }];
  if (pinned === null) warnings.push(`${provider} contract is floating (no explicit version pinned).`);
  if (changelog) {
    selected.push({ ...changelog, version: null, resolution: 'floating', confidence: 'low', reason: `${provider} changelog (announcement context).`, evidence: [{ kind: 'heuristic', detail: changelog.url }] });
  }
  return { selected, unresolved: [], warnings };
}

export interface DiscoverInput {
  workspace: string;
  files: readonly SourceFile[];
  /** Provider names already detected by scan/findings (evidence). */
  detectedProviderNames: readonly string[];
  /** Declared sources from .driftlockrc.json (if any). */
  declaredSources?: readonly DeclaredSource[];
}

async function readManifestDeps(workspace: string): Promise<DetectedSdk[]> {
  const out: DetectedSdk[] = [];
  const pkg = await readText(join(workspace, 'package.json'));
  if (pkg) out.push(...detectSdksFromPackageJson(pkg, 'package.json'));
  // requirements.txt
  const req = await readText(join(workspace, 'requirements.txt'));
  if (req) {
    for (const line of req.split('\n')) {
      const m = /^\s*([A-Za-z0-9_.-]+)\s*(?:[=<>!~]=?\s*([^#\s]+))?/.exec(line);
      if (!m) continue;
      const name = m[1].toLowerCase();
      if (name === 'stripe') out.push({ provider: 'Stripe', packageName: 'stripe', version: m[2] ?? null, manifest: 'requirements.txt', evidence: [{ kind: 'manifest', detail: `requirements.txt contains stripe${m[2] ? `==${m[2]}` : ''}`, file: 'requirements.txt' }] });
    }
  }
  // pyproject.toml (very small/rough parse - no deps, just look for stripe)
  const pyproject = await readText(join(workspace, 'pyproject.toml'));
  if (pyproject) {
    const m = /["']stripe(?:[=<>!~][^"']*)?["']|^\s*stripe\s*=\s*["']([^"']+)["']/m.exec(pyproject);
    if (m) out.push({ provider: 'Stripe', packageName: 'stripe', version: m[1] ?? null, manifest: 'pyproject.toml', evidence: [{ kind: 'manifest', detail: `pyproject.toml references stripe`, file: 'pyproject.toml' }] });
  }
  // go.mod
  const gomod = await readText(join(workspace, 'go.mod'));
  if (gomod) {
    for (const line of gomod.split('\n')) {
      const m = /^\s*(github\.com\/stripe\/stripe-go\/v\d+)\s+(\S+)/.exec(line);
      if (m) out.push({ provider: 'Stripe', packageName: m[1], version: m[2], manifest: 'go.mod', evidence: [{ kind: 'manifest', detail: `go.mod requires ${m[1]} ${m[2]}`, file: 'go.mod' }] });
    }
  }
  return dedupeSdks(out);
}

async function readLockSdks(workspace: string): Promise<DetectedSdk[]> {
  const out: DetectedSdk[] = [];
  for (const name of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']) {
    const text = await readText(join(workspace, name));
    if (text) out.push(...detectSdksFromLockfile(text, name));
  }
  return dedupeSdks(out);
}

function mergeSdkVersions(manifests: DetectedSdk[], locks: DetectedSdk[]): DetectedSdk[] {
  // Prefer lockfile resolved version when manifest has a range.
  const out = dedupeSdks([...manifests]);
  for (const lock of locks) {
    const existing = out.find((s) => s.provider === lock.provider && s.packageName === lock.packageName);
    if (existing) {
      if (!existing.version || /^[\^~><=* ]/.test(existing.version)) {
        if (lock.version) existing.version = lock.version;
      }
      for (const e of lock.evidence) pushEvidence(existing.evidence, e);
      if (!existing.manifest.includes(lock.manifest)) existing.manifest = `${existing.manifest}+${lock.manifest}`;
    } else {
      out.push(lock);
    }
  }
  return dedupeSdks(out);
}

/**
 * Main discovery entrypoint. Pure-ish: reads workspace files, no network.
 */
export async function discoverRepository(input: DiscoverInput): Promise<DiscoveryResult> {
  const manifestSdks = await readManifestDeps(input.workspace);
  const lockSdks = await readLockSdks(input.workspace);
  const sdks = mergeSdkVersions(manifestSdks, lockSdks);
  const apiVersions = detectApiVersionFromFiles(input.files);
  const providers = detectProvidersFromSignals(sdks, input.files, input.detectedProviderNames);
  const localContracts = await findLocalSpecs(input.workspace);

  const selected: ContractCandidate[] = [];
  const unresolved: Array<{ provider: string; reason: string; evidence: DiscoveryEvidence[] }> = [];
  const warnings: string[] = [];

  // 1. Declared sources win (explicit, from repo config).
  const declared = [...(input.declaredSources ?? [])];
  if (declared.length > 0) {
    for (const d of declared) {
      selected.push({
        provider: d.provider,
        kind: d.kind,
        label: d.label,
        url: d.url,
        origin: 'declared',
        version: null,
        resolution: d.kind === 'spec' ? 'pinned' : 'floating',
        confidence: 'high',
        reason: `Declared by repository config (${'.driftlockrc.json'}).`,
        evidence: [{ kind: 'config', detail: `Declared source: ${d.url}`, file: '.driftlockrc.json' }],
      });
    }
    // still report local specs/providers as evidence, but don't override declared
    return { providers, sdks, apiVersions, localContracts, selected, unresolved, warnings };
  }

  // 2. Local specs in repo (prefer over registry guessing).
  // Only auto-select local specs that can be attributed to a detected provider,
  // OR if there is exactly one local spec and one detected provider.
  const detectedNames = new Set(providers.map((p) => p.name.toLowerCase()));
  const attributedLocal = localContracts.filter((c) => c.provider !== 'unknown' && detectedNames.has(c.provider.toLowerCase()));
  const unattributedLocal = localContracts.filter((c) => c.provider === 'unknown');

  if (attributedLocal.length > 0) {
    for (const c of attributedLocal) selected.push(c);
  } else if (localContracts.length === 1 && providers.length === 1 && unattributedLocal.length === 1) {
    // One local spec, one detected provider - attribute with medium confidence.
    const only = unattributedLocal[0];
    const provider = providers[0].name;
    selected.push({
      ...only,
      provider,
      resolution: 'pinned',
      confidence: 'medium',
      reason: `Single local spec (${only.label.replace('local ', '')}) found in repo; attributed to detected provider ${provider}. Review if incorrect.`,
      evidence: [...only.evidence, ...providers[0].evidence.slice(0, 3)],
    });
    warnings.push(`Local spec attributed to ${provider} by single-provider heuristic; confirm if wrong.`);
  } else if (localContracts.length > 1 && unattributedLocal.length > 0) {
    unresolved.push({
      provider: 'unknown',
      reason: `${unattributedLocal.length} local spec file(s) found but provider could not be attributed safely.`,
      evidence: unattributedLocal.flatMap((c) => c.evidence),
    });
    warnings.push('Local spec files found but not attributed; add .driftlockrc.json or provider metadata to disambiguate.');
  }

  // 3. Registry fallback for detected providers that have no selected local/declared source.
  for (const provider of providers) {
    if (selected.some((s) => s.provider.toLowerCase() === provider.name.toLowerCase())) continue;
    const pSdks = sdks.filter((s) => s.provider === provider.name);
    const pEvidence = provider.evidence;
    if (provider.name === 'Stripe') {
      const res = pickStripeSpec(pSdks, apiVersions, pEvidence);
      selected.push(...res.selected);
      unresolved.push(...res.unresolved);
      warnings.push(...res.warnings);
      continue;
    }
    if (registryCandidates(provider.name).length > 0) {
      const res = pickGenericSpec(provider.name, pSdks, apiVersions, pEvidence);
      selected.push(...res.selected);
      unresolved.push(...res.unresolved);
      warnings.push(...res.warnings);
      continue;
    }
    unresolved.push({
      provider: provider.name,
      reason: `No provider mapping or contract source is known for ${provider.name}; detected from call sites but not auto-monitored. Add .driftlockrc.json or a source URL in the dashboard to track it.`,
      evidence: pEvidence,
    });
    warnings.push(`${provider.name} detected but no contract source is known; detection only.`);
  }

  // Safety: never select a floating registry source when it conflicts? (already handled above)
  // Also do not select duplicates
  const deduped: ContractCandidate[] = [];
  const seen = new Set<string>();
  for (const s of selected) {
    const key = `${s.provider}::${s.kind}::${s.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }

  return { providers, sdks, apiVersions, localContracts, selected: deduped, unresolved, warnings };
}

/** Persisted shape stored in repo_kv for UI/audit. */
export function discoverySummary(result: DiscoveryResult): Record<string, unknown> {
  return {
    providers: result.providers.map((p) => ({ name: p.name, confidence: p.confidence, evidence: p.evidence.slice(0, 10) })),
    sdks: result.sdks.map((s) => ({ provider: s.provider, packageName: s.packageName, version: s.version, manifest: s.manifest })),
    apiVersions: result.apiVersions,
    localContracts: result.localContracts.map((c) => ({ provider: c.provider, label: c.label, url: c.url, version: c.version, resolution: c.resolution })),
    selected: result.selected.map((c) => ({ provider: c.provider, kind: c.kind, label: c.label, url: c.url, origin: c.origin, version: c.version, resolution: c.resolution, confidence: c.confidence, reason: c.reason })),
    unresolved: result.unresolved,
    warnings: result.warnings,
  };
}
