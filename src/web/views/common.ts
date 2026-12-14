import type { DriftRow, JobRow, RepoRow } from '../db.ts';
import { badge, escapeHtml, type Tone } from './layout.ts';
import { endpointOf, parseChangeEvent } from '../pipeline/shared.ts';

export function driftHeadline(drift: DriftRow): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  if (first) return endpointOf(first.path);
  return drift.source_id;
}

export function driftChangeLine(drift: DriftRow): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  if (!first) return drift.summary;
  const before = first.before === null ? 'absent' : first.before;
  const after = first.after === null ? 'removed' : first.after;
  return `${first.path.split(' ').pop() ?? first.path}: ${before} → ${after} (${first.detail})`;
}

export function driftPath(drift: DriftRow): string {
  const event = parseChangeEvent(drift.payload);
  const first = event?.drift.find((item) => item.kind === 'breaking') ?? event?.drift[0];
  return first?.path.split(' ').pop() ?? '';
}

export function repoLabel(repo: RepoRow): string {
  return repo.full_name;
}

export function providerChips(providers: readonly string[]): string {
  if (providers.length === 0) return '<span class="muted small">none detected</span>';
  return providers.map((provider) => badge(provider, 'neutral')).join(' ');
}

export function jobTypeLabel(type: JobRow['type']): string {
  if (type === 'sync_repo') return 'Repository sync';
  if (type === 'investigate') return 'Impact investigation';
  if (type === 'remediate') return 'Fix + proof';
  if (type === 'create_pr') return 'Pull request';
  return 'PR status refresh';
}

export function jobStatus(job: JobRow): { label: string; tone: Tone } {
  if (job.status === 'succeeded') return { label: 'succeeded', tone: 'ok' };
  if (job.status === 'running') return { label: `${job.progress}%`, tone: 'info' };
  if (job.status === 'discovering') return { label: 'discovering', tone: 'info' };
  if (job.status === 'queued') return { label: 'queued', tone: 'neutral' };
  if (job.status === 'cancelled') return { label: 'cancelled', tone: 'neutral' };
  return { label: 'failed', tone: 'danger' };
}

export function verificationBadge(input: { verified: boolean; reason: string }): string {
  if (input.verified) return `<span class="provenance provenance-verified" title="${escapeHtml(input.reason)}">verified</span>`;
  return `<span class="provenance provenance-unverified" title="${escapeHtml(input.reason)}">unverified</span>`;
}

export function provenance(label: 'verified' | 'inferred' | 'unverified' | 'failed'): string {
  return `<span class="provenance provenance-${label}">${label}</span>`;
}
