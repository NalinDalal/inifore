import { readFile } from 'node:fs/promises';
import type { Database, DriftRow, InvestigationRow, RepoRow } from '../db.ts';
import { nowIso } from '../db.ts';
import { hashToken } from '../crypto.ts';
import type { EvidenceSnapshot, NormalizedChangeEvent, DriftEvent, RepoMapping } from '../../observer/types.ts';
import type { Contract, Impact } from '../../contract/types.ts';
import { readWorkspaceFile, safeRepoPath } from '../workspaces.ts';

export function parseJsonRecord(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function parseJsonArray(text: string | null): unknown[] {
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function isDriftEvent(value: unknown): value is DriftEvent {
  if (!isRecord(value)) return false;
  return typeof value.source === 'string'
    && (value.kind === 'breaking' || value.kind === 'warning' || value.kind === 'info')
    && typeof value.category === 'string'
    && typeof value.path === 'string'
    && typeof value.detail === 'string'
    && (value.before === null || typeof value.before === 'string')
    && (value.after === null || typeof value.after === 'string');
}

function isEvidenceRef(value: unknown): boolean {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  return typeof value.snapshotId === 'string'
    && typeof value.hash === 'string'
    && typeof value.url === 'string'
    && typeof value.fetchedAt === 'string';
}

export function parseChangeEvent(text: string): NormalizedChangeEvent | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!isRecord(parsed)) return null;
  if (typeof parsed.id !== 'string' || typeof parsed.provider !== 'string') return null;
  if (typeof parsed.sourceId !== 'string' || typeof parsed.summary !== 'string') return null;
  if (typeof parsed.detectedAt !== 'string') return null;
  if (!Array.isArray(parsed.drift) || !parsed.drift.every(isDriftEvent)) return null;
  if (!Array.isArray(parsed.citations)) return null;
  if (!isEvidenceRef(parsed.before) || !isEvidenceRef(parsed.after) || !isRecord(parsed.after)) return null;
  const sourceKind = parsed.sourceKind;
  const signal = parsed.signal;
  if (sourceKind !== 'spec' && sourceKind !== 'changelog' && sourceKind !== 'docs' && sourceKind !== 'release') return null;
  if (signal !== 'announcement' && signal !== 'spec' && signal !== 'runtime') return null;
  const before = toEvidenceRef(parsed.before);
  const after = toEvidenceRef(parsed.after);
  if (!after) return null;
  return {
    id: parsed.id,
    provider: parsed.provider,
    sourceId: parsed.sourceId,
    sourceKind,
    signal,
    detectedAt: parsed.detectedAt,
    status: parsed.status === 'acknowledged' ? 'acknowledged' : 'new',
    summary: parsed.summary,
    before,
    after,
    drift: parsed.drift.filter(isDriftEvent),
    citations: stringArray(parsed.citations),
  };
}

function toEvidenceRef(value: unknown): NormalizedChangeEvent['before'] {
  if (!isRecord(value)) return null;
  if (typeof value.snapshotId !== 'string' || typeof value.hash !== 'string'
    || typeof value.url !== 'string' || typeof value.fetchedAt !== 'string') return null;
  return { snapshotId: value.snapshotId, hash: value.hash, url: value.url, fetchedAt: value.fetchedAt };
}

export function parseImpacts(text: string): Impact[] {
  const raw = parseJsonArray(text);
  const out: Impact[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const event = entry.event;
    const contract = entry.contract;
    const field = entry.field;
    const confidence = entry.confidence;
    if (!isDriftEvent(event) || !isRecord(contract) || !isRecord(field)) continue;
    if (typeof contract.file !== 'string' || typeof contract.line !== 'number') continue;
    if (typeof field.path !== 'string' || typeof field.line !== 'number') continue;
    if (confidence !== 'exact' && confidence !== 'field') continue;
    const parsedContract: Contract = {
      file: contract.file,
      line: contract.line,
      source: contract.source === 'destructure' || contract.source === 'zod' ? contract.source : 'property-access',
      provider: typeof contract.provider === 'string' ? contract.provider : null,
      target: typeof contract.target === 'string' ? contract.target : null,
      snippet: typeof contract.snippet === 'string' ? contract.snippet : '',
      fields: [{
        path: field.path,
        type: typeof field.type === 'string' ? field.type : 'unknown',
        line: field.line,
        ...(typeof field.snippet === 'string' ? { snippet: field.snippet } : {}),
      }],
    };
    out.push({ event, contract: parsedContract, field: parsedContract.fields[0], confidence });
  }
  return out;
}

export function severityOf(event: NormalizedChangeEvent): DriftRow['severity'] {
  if (event.drift.some((drift) => drift.kind === 'breaking')) return 'breaking';
  if (event.drift.some((drift) => drift.kind === 'warning')) return 'warning';
  return 'info';
}

/** Stable row id for a provider source. The provider leads so the row is
 * readable, and the URL keeps two sources with the same label from colliding. */
export function sourceRowId(
  provider: string,
  kind: string,
  label: string,
  repoId: string,
  url: string,
): string {
  return `${provider}:${kind}:${label}:${repoId}:${hashToken(url).slice(0, 10)}`;
}

/** `GET /v1/invoices 200.data[].amount_paid` -> `GET /v1/invoices`. */
export function endpointOf(path: string): string {
  const match = /^([A-Z]+ \S+) \d{3}\b/.exec(path);
  if (match) return match[1];
  const [head] = path.split(' ');
  return head.length > 0 ? head : path;
}

export function fieldTail(path: string): string | null {
  const last = path.split(' ').pop() ?? '';
  const segments = last.replace(/\[\]/g, '').split('.');
  if (segments.length < 2) return null;
  const tail = segments[segments.length - 1];
  return tail && !/^\d+$/.test(tail) ? tail : null;
}

export function repoMapping(repo: RepoRow): RepoMapping {
  return { name: repo.full_name, path: repo.workspace };
}

export async function kvGet(db: Database, repoId: string, key: string): Promise<string | null> {
  const row = await db.get('SELECT value FROM repo_kv WHERE repo_id = $1 AND key = $2', [repoId, key]);
  return row ? String(row['value']) : null;
}

export async function kvSet(db: Database, repoId: string, key: string, value: string): Promise<void> {
  await db.run(
    `INSERT INTO repo_kv (repo_id, key, value, updated_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (repo_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [repoId, key, value, nowIso()],
  );
}

export async function kvDelete(db: Database, repoId: string, key: string): Promise<void> {
  await db.run('DELETE FROM repo_kv WHERE repo_id = $1 AND key = $2', [repoId, key]);
}

export async function storeEvidence(db: Database, repoId: string, snapshots: readonly EvidenceSnapshot[]): Promise<void> {
  if (snapshots.length === 0) return;
  await db.transaction(async (tx) => {
    for (const snapshot of snapshots) {
      await tx.run(
        `INSERT INTO evidence (id, repo_id, source_id, provider, kind, hash, fetched_at, url, body)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [snapshot.id, repoId, snapshot.sourceId, snapshot.provider, snapshot.sourceKind, snapshot.hash, snapshot.fetchedAt, snapshot.url, snapshot.body],
      );
    }
  });
}

export async function evidenceBody(db: Database, repoId: string, sourceId: string, hash: string): Promise<string | null> {
  const row = await db.get('SELECT body FROM evidence WHERE repo_id = $1 AND source_id = $2 AND hash = $3', [
    repoId,
    sourceId,
    hash,
  ]);
  return row ? String(row['body']) : null;
}

export interface VerifiedLocation {
  claim: string;
  path: string | null;
  line: number | null;
  snippet: string | null;
  exists: boolean;
  verified: boolean;
  reason: string;
}

/**
 * Agent-cited files are claims, not facts. A location is only marked verified
 * when the path exists inside the workspace and the cited field appears there.
 */
export async function verifyLocations(
  workspace: string,
  claims: readonly string[],
  fieldNames: readonly string[],
): Promise<VerifiedLocation[]> {
  const fields = fieldNames.map((name) => name.trim()).filter((name) => name.length > 0);
  const out: VerifiedLocation[] = [];
  for (const claim of claims.slice(0, 40)) {
    const parsed = splitClaim(claim);
    if (!parsed) {
      out.push({ claim, path: null, line: null, snippet: null, exists: false, verified: false, reason: 'not a repository path' });
      continue;
    }
    const path = safeRepoPath(workspace, parsed.path);
    if (!path) {
      out.push({ claim, path: parsed.path, line: parsed.line, snippet: null, exists: false, verified: false, reason: 'path escapes the repository' });
      continue;
    }
    const content = await readWorkspaceFile(workspace, parsed.path);
    if (content === null) {
      out.push({ claim, path: parsed.path, line: parsed.line, snippet: null, exists: false, verified: false, reason: 'file not found in repository' });
      continue;
    }
    const lines = content.split('\n');
    const targetLine = parsed.line !== null && parsed.line >= 1 && parsed.line <= lines.length ? parsed.line : null;
    const snippet = targetLine ? lines[targetLine - 1] : null;
    // A decision often cites one line per changed field, so every field the
    // drift touched is a valid thing to find on the cited line.
    const fieldPresent = fields.some((name) => content.includes(name));
    const lineMatches = targetLine !== null && fields.some((name) => (lines[targetLine - 1] ?? '').includes(name));
    out.push({
      claim,
      path: parsed.path,
      line: targetLine,
      snippet: snippet === null ? null : snippet.trim().slice(0, 200),
      exists: true,
      verified: fieldPresent && (targetLine === null || lineMatches),
      reason: targetLine !== null && !lineMatches
        ? 'file exists but the cited line does not reference the changed field'
        : fieldPresent ? 'field reference found' : 'file exists but the changed field is not referenced',
    });
  }
  return out;
}

/**
 * Citations the agent produced that neither the stored evidence nor the
 * repository supports. A repository path that resolves to the changed field is
 * supported evidence, so it must never be reported as invented.
 */
export function unsupportedCitations(
  citations: readonly string[],
  evidence: readonly string[],
  verified: readonly VerifiedLocation[],
): string[] {
  const supported = new Set(evidence.map((item) => item.trim()));
  for (const entry of verified) {
    if (entry.verified) supported.add(entry.claim.trim());
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const citation of citations) {
    const claim = citation.trim();
    if (claim.length === 0 || seen.has(claim)) continue;
    if (/^https?:\/\//i.test(claim)) continue;
    if (supported.has(claim)) continue;
    seen.add(claim);
    out.push(claim);
  }
  return out.slice(0, 40);
}

function splitClaim(claim: string): { path: string; line: number | null } | null {
  const cleaned = claim.trim().replace(/^`|`$/g, '').replace(/^\.\//, '');
  const match = /^([^\s:]+)(?::(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const path = match[1];
  if (path.includes(' ')) return null;
  const line = match[2] ? Number.parseInt(match[2], 10) : null;
  return { path, line: Number.isFinite(line) ? line : null };
}

export function decisionRecord(row: InvestigationRow): Record<string, unknown> | null {
  return parseJsonRecord(row.decision);
}

export async function fileExistsInWorkspace(workspace: string, path: string): Promise<boolean> {
  const full = safeRepoPath(workspace, path);
  if (!full) return false;
  try { await readFile(full, 'utf8'); return true; } catch { return false; }
}
