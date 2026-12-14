import type { DriftRow, InvestigationRow, JobRow, PullRequestRow, RemediationRow, RepoRow } from '../db.ts';
import { badge, classificationBadge, codeBlock, escapeHtml, formatTime, jobPanel, pageHeader, remediationStatusBadge, renderDiff, severityBadge, timeAgo } from './layout.ts';
import { driftHeadline, provenance, verificationBadge } from './common.ts';
import { fieldTail, isRecord, parseChangeEvent, parseImpacts, parseJsonArray, parseJsonRecord } from '../pipeline/shared.ts';
import type { InvestigationDecision } from '../../observer/types.ts';

export interface RemediationEventView { seq:number; event_type:string; actor:string; status:string|null; command:string|null; exit_code:number|null; duration_ms:number|null; metadata:string|null; created_at:string; }

export interface ChangeDetailInput {
  drift: DriftRow;
  repo: RepoRow;
  investigation: InvestigationRow | null;
  remediation: RemediationRow | null;
  pullRequest: PullRequestRow | null;
  csrf: string;
  activeInvestigateJob: JobRow | null;
  activeRemediateJob: JobRow | null;
  activePrJob: JobRow | null;
  agentConfigured: boolean;
  canOpenPullRequest: boolean;
  githubReady: boolean;
  discovery?: Record<string, unknown> | null;
  remediationEvents?: RemediationEventView[];
}

interface VerifiedLocation {
  claim: string;
  path: string | null;
  line: number | null;
  snippet: string | null;
  exists: boolean;
  verified: boolean;
  reason: string;
}

function parseDecision(text: string | null): InvestigationDecision | null {
  const record = parseJsonRecord(text);
  if (!record) return null;
  const classification = record.classification;
  if (classification !== 'not_affected' && classification !== 'potentially_affected' && classification !== 'affected') return null;
  return {
    repo: String(record.repo ?? ''),
    eventId: String(record.eventId ?? ''),
    provider: String(record.provider ?? ''),
    classification,
    confidence: record.confidence === 'high' || record.confidence === 'low' ? record.confidence : 'medium',
    summary: String(record.summary ?? ''),
    citations: Array.isArray(record.citations) ? record.citations.filter((item): item is string => typeof item === 'string') : [],
    impactedFiles: Array.isArray(record.impactedFiles) ? record.impactedFiles.filter((item): item is string => typeof item === 'string') : [],
    nextAction: record.nextAction === 'remediate' || record.nextAction === 'none' ? record.nextAction : 'monitor',
  };
}

function parseVerified(text: string): VerifiedLocation[] {
  const out: VerifiedLocation[] = [];
  for (const entry of parseJsonArray(text)) {
    if (!isRecord(entry)) continue;
    const record = entry;
    out.push({
      claim: String(record.claim ?? ''),
      path: record.path === null ? null : String(record.path),
      line: typeof record.line === 'number' ? record.line : null,
      snippet: record.snippet === null ? null : String(record.snippet),
      exists: record.exists === true,
      verified: record.verified === true,
      reason: String(record.reason ?? ''),
    });
  }
  return out;
}

function parseReport(text: string | null): {
  proven: boolean;
  changedFiles: string[];
  unverified: string[];
  integrity: { preserved: boolean; missingTitles: string[]; addedTitles: string[] } | null;
  gates: { name: string; passed: boolean; detail: string }[];
} | null {
  const record = parseJsonRecord(text);
  if (!record) return null;
  const proof = parseJsonRecord(JSON.stringify(record.proof ?? null));
  const integrity = parseJsonRecord(JSON.stringify(record.integrity ?? null));
  const gates: { name: string; passed: boolean; detail: string }[] = [];
  if (proof && Array.isArray(proof.gates)) {
    for (const raw of proof.gates) {
      if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.passed !== 'boolean') continue;
      const gate = raw;
      gates.push({ name: gate.name, passed: gate.passed, detail: String(gate.detail ?? '') });
    }
  }
  return {
    proven: record.proven === true,
    changedFiles: Array.isArray(record.changedFiles) ? record.changedFiles.filter((item): item is string => typeof item === 'string') : [],
    unverified: Array.isArray(record.unverified) ? record.unverified.filter((item): item is string => typeof item === 'string') : [],
    integrity: integrity
      ? {
        preserved: integrity.preserved === true,
        missingTitles: Array.isArray(integrity.missingTitles) ? integrity.missingTitles.filter((item): item is string => typeof item === 'string') : [],
        addedTitles: Array.isArray(integrity.addedTitles) ? integrity.addedTitles.filter((item): item is string => typeof item === 'string') : [],
      }
      : null,
    gates,
  };
}

function changeRows(drift: DriftRow): string {
  const event = parseChangeEvent(drift.payload);
  if (!event) return `<p class="danger-text small">Stored change payload is unreadable. Re-run the sync for this repository.</p>`;
  return `<div class="change-list">${event.drift.map((change) => `
    <div class="change-item">
      <div class="change-head">
       ${badge(change.kind, change.kind === 'breaking' ? 'danger' : change.kind === 'warning' ? 'warn' : 'neutral')}
        <span class="mono change-path">${escapeHtml(change.path)}</span>
        <span class="tiny muted">${escapeHtml(change.category)}</span>
      </div>
      <div class="change-values">
        <span class="change-before">${escapeHtml(change.before === null ? 'absent' : change.before)}</span>
        <span class="change-arrow" aria-hidden="true">→</span>
        <span class="change-after">${escapeHtml(change.after === null ? 'removed' : change.after)}</span>
      </div>
      <div class="small muted">${escapeHtml(change.detail)}</div>
    </div>`).join('')}</div>`;
}

function evidencePanel(drift: DriftRow): string {
  const event = parseChangeEvent(drift.payload);
  if (!event) return '';
  const links: string[] = [];
  if (event.before) {
    links.push(`<li class="evidence-item"><div class="evidence-head"><span class="strong small">Before</span><span class="tiny muted">${escapeHtml(formatTime(event.before.fetchedAt))}</span></div><a class="evidence-url" href="${escapeHtml(event.before.url)}" rel="noreferrer noopener" target="_blank">${escapeHtml(event.before.url)}</a><div class="tiny muted mono" style="margin-top:4px">sha256:${escapeHtml(event.before.hash.slice(0, 16))}…</div></li>`);
  }
  if (event.after) {
    links.push(`<li class="evidence-item"><div class="evidence-head"><span class="strong small">After</span><span class="tiny muted">${escapeHtml(formatTime(event.after.fetchedAt))}</span></div><a class="evidence-url" href="${escapeHtml(event.after.url)}" rel="noreferrer noopener" target="_blank">${escapeHtml(event.after.url)}</a><div class="tiny muted mono" style="margin-top:4px">sha256:${escapeHtml(event.after.hash.slice(0, 16))}…</div></li>`);
  }
  if (links.length === 0) return '';
  return `<section class="panel">
    <div class="panel-head"><h2>Evidence</h2><span class="tiny muted">Fetched by DriftLock, stored by hash</span></div>
    <div class="panel-body"><ul class="evidence-list">${links.join('')}</ul></div>
  </section>`;
}

function impactsPanel(drift: DriftRow): string {
  const impacts = parseImpacts(drift.impacts);
  if (impacts.length === 0) {
    return `<section class="panel">
      <div class="panel-head"><h2>Impact on this repository</h2><span class="provenance provenance-verified">deterministic</span></div>
      <div class="panel-body"><p class="small muted">No call site in this repository reads the changed field. DriftLock matched ${escapeHtml(drift.provider)} usage against the changed paths and found nothing.</p></div>
    </section>`;
  }
  return `<section class="panel">
    <div class="panel-head"><h2>Impact on this repository</h2><span class="tiny muted">${impacts.length} matched field${impacts.length === 1 ? '' : 's'} · deterministic</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Location</th><th>Field</th><th>Confidence</th><th>Source line</th></tr></thead>
      <tbody>${impacts.map((impact) => `<tr>
        <td><span class="mono small">${escapeHtml(impact.contract.file)}:${impact.contract.line}</span></td>
        <td><span class="mono small">${escapeHtml(impact.field.path)}</span> <span class="tiny muted">${escapeHtml(impact.field.type)}</span></td>
        <td>${badge(impact.confidence, impact.confidence === 'exact' ? 'ok' : 'warn')}</td>
        <td><span class="mono tiny snippet">${escapeHtml(impact.contract.snippet.trim().slice(0, 120))}</span></td>
      </tr>`).join('')}</tbody>
    </table></div>
  </section>`;
}

function investigationPanel(input: ChangeDetailInput): string {
  const { investigation } = input;
  if (!investigation) {
    return `<section class="panel">
      <div class="panel-head"><h2>Investigation</h2>${badge('not started', 'neutral')}</div>
      <div class="panel-body">
        <p class="small muted" style="margin-bottom:12px">The deterministic match is complete. An investigation asks an external agent to read the repository and classify the real impact; DriftLock then verifies any cited file and line before trusting it.</p>
        ${input.agentConfigured
          ? `<form method="post" action="/changes/${escapeHtml(input.drift.id)}/investigate">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-primary" type="submit" ${input.activeInvestigateJob ? 'disabled' : ''}>${input.activeInvestigateJob ? 'Investigation queued' : 'Investigate impact'}</button></form>`
          : `<p class="notice notice-warn small">No investigation agent is configured. Set <span class="mono">DRIFTLOCK_AGENT_CMD</span> (or a local operator command in Settings) before investigating.</p>`}
      </div>
    </section>`;
  }

  const decision = parseDecision(investigation.decision);
  const verified = parseVerified(investigation.verified_locations);
  const runMeta = parseJsonRecord(investigation.run_meta);
  const conflict = runMeta?.conflict === true;
  const unknownCitations = runMeta && Array.isArray(runMeta.citationsUnknown)
    ? runMeta.citationsUnknown.filter((item): item is string => typeof item === 'string')
    : [];

  const claimRows = verified.length === 0
    ? '<p class="small muted">The agent cited no repository files.</p>'
    : `<div class="table-wrap"><table>
        <thead><tr><th>Agent claim</th><th>Source</th><th>Status</th></tr></thead>
        <tbody>${verified.map((entry) => `<tr>
          <td><span class="mono small">${escapeHtml(entry.claim)}</span></td>
          <td>${entry.snippet === null ? '<span class="muted small">—</span>' : `<span class="mono tiny snippet">${escapeHtml(entry.snippet)}</span>`}</td>
          <td>${verificationBadge({ verified: entry.verified, reason: entry.reason })}<div class="tiny muted">${escapeHtml(entry.reason)}</div></td>
        </tr>`).join('')}</tbody>
      </table></div>`;

  return `<section class="panel">
    <div class="panel-head">
      <h2>Investigation</h2>
      <div class="actions-row">${classificationBadge(decision?.classification ?? investigation.classification)}${badge(investigation.status, 'neutral')}${provenance('inferred')}</div>
    </div>
    <div class="panel-body stack">
      ${conflict ? `<p class="notice notice-danger small">The agent classified this as <span class="strong">not affected</span>, but the deterministic matcher found ${parseImpacts(input.drift.impacts).length} impacted call site(s). Trust the code, not the summary: review the matched fields above.</p>` : ''}
      ${investigation.summary ? `<p class="small">${escapeHtml(investigation.summary)}</p>` : ''}
      ${decision ? `<dl class="kv">
        <dt>Classification</dt><dd>${classificationBadge(decision.classification)}</dd>
        <dt>Confidence</dt><dd>${badge(decision.confidence, decision.confidence === 'high' ? 'ok' : decision.confidence === 'low' ? 'warn' : 'info')}</dd>
        <dt>Next action</dt><dd>${escapeHtml(decision.nextAction)}</dd>
      </dl>` : `<p class="notice notice-warn small">${escapeHtml(investigation.error ?? 'No valid decision was produced. The investigation is marked for manual review.')}</p>`}
      <div>
        <div class="section-head"><h3>Agent claims, verified against the repository</h3><span class="tiny muted">${verified.filter((entry) => entry.verified).length}/${verified.length} verified</span></div>
        ${claimRows}
      </div>
      ${unknownCitations.length > 0 ? `<p class="notice notice-warn small">Citations not present in the stored evidence: <span class="mono">${unknownCitations.map(escapeHtml).join(', ')}</span></p>` : ''}
      ${runMeta ? `<details class="disclosure"><summary>Run details</summary><div class="disclosure-body"><dl class="kv">
        <dt>Agent command</dt><dd class="mono small">${escapeHtml(String(runMeta.agent ?? 'not configured'))}</dd>
        <dt>Exit</dt><dd>${escapeHtml(String(runMeta.exit ?? 'n/a'))}${runMeta.timedOut === true ? ' (timed out)' : ''}</dd>
        <dt>Duration</dt><dd>${escapeHtml(`${Math.round(Number(runMeta.durationMs ?? 0) / 1000)}s`)}</dd>
        <dt>Deterministic matches</dt><dd>${escapeHtml(String(runMeta.deterministicImpacts ?? 0))}</dd>
      </dl>${investigation.log_path ? `<p class="small" style="margin-top:10px"><a href="/changes/${escapeHtml(input.drift.id)}/artifact/agent.log">Open agent log</a> · <a href="/changes/${escapeHtml(input.drift.id)}/artifact/decision.json">Decision JSON</a> · <a href="/changes/${escapeHtml(input.drift.id)}/artifact/packet.json">Investigation packet</a></p>` : ''}</div></details>` : ''}
      <div class="actions-row">
        <form method="post" action="/changes/${escapeHtml(input.drift.id)}/investigate" class="inline">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-sm" type="submit" ${input.activeInvestigateJob ? 'disabled' : ''}>${input.activeInvestigateJob ? 'Investigation queued' : 'Re-run investigation'}</button></form>
      </div>
    </div>
  </section>`;
}

function remediationPanel(input: ChangeDetailInput): string {
  const { remediation, investigation, drift, repo } = input;
  if (!remediation) {
    const eligible = investigation?.classification === 'affected';
    return `<section class="panel">
      <div class="panel-head"><h2>Remediation</h2>${badge('not started', 'neutral')}</div>
      <div class="panel-body">
        <p class="small muted" style="margin-bottom:12px">A fix is attempted only after an investigation classifies this change as <span class="strong">affected</span> and deterministic call sites exist. The agent proposes a patch; DriftLock runs the red / green / conformance gates and rejects anything it cannot prove.</p>
        ${eligible
          ? `<form method="post" action="/changes/${escapeHtml(drift.id)}/remediate">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-primary" type="submit" ${input.activeRemediateJob || !input.agentConfigured ? 'disabled' : ''}>${input.activeRemediateJob ? 'Remediation queued' : 'Propose a fix'}</button>${!input.agentConfigured ? '<span class="hint" style="margin-left:8px">No agent configured.</span>' : ''}</form>`
          : `<p class="notice small">Unavailable: this change is ${investigation ? escapeHtml(investigation.classification ?? 'not classified') : 'not investigated'}. Remediation is gated on an <span class="strong">affected</span> classification.</p>`}
      </div>
    </section>`;
  }

  const report = parseReport(remediation.report);
  const changedFiles = parseJsonArray(remediation.changed_files).filter((item): item is string => typeof item === 'string');
  const runMeta = parseJsonRecord(remediation.run_meta);
  const patchDigest = runMeta && typeof runMeta.patchDigest === 'string' ? runMeta.patchDigest : null;
  const outOfScope = runMeta && Array.isArray(runMeta.outOfScopeFiles) ? runMeta.outOfScopeFiles.filter((x):x is string=>typeof x==='string') : [];
  const events = input.remediationEvents ?? [];

  return `<section class="panel">
    <div class="panel-head">
      <h2>Remediation</h2>
      <div class="actions-row">${remediationStatusBadge(remediation.status)}${report ? provenance(report.proven ? 'verified' : 'unverified') : ''}</div>
    </div>
    <div class="panel-body stack">
      ${remediation.error ? `<p class="notice notice-danger small">${escapeHtml(remediation.error)}</p>` : ''}
      ${report === null
        ? `<p class="small muted">${remediation.status === 'running' || remediation.status === 'queued' ? 'Remediation is running. The page will refresh when it finishes.' : 'No verified report was produced.'}</p>`
        : `<div class="callout-grid">
            ${report.gates.map((gate) => `<div class="callout"><div class="callout-label">${escapeHtml(gate.name)} gate</div><div class="callout-value ${gate.passed ? 'ok-text' : 'danger-text'} strong">${gate.passed ? 'PASS' : 'FAIL'}</div><div class="tiny muted" style="margin-top:4px">${escapeHtml(gate.detail)}</div></div>`).join('')}
            <div class="callout"><div class="callout-label">Test integrity</div><div class="callout-value ${report.integrity?.preserved ? 'ok-text' : 'danger-text'} strong">${report.integrity?.preserved ? 'Preserved' : 'Not proven'}</div><div class="tiny muted" style="margin-top:4px">${report.integrity && report.integrity.addedTitles.length > 0 ? `${report.integrity.addedTitles.length} test(s) added` : 'No new test titles'}</div></div>
          </div>
          ${report.unverified.length > 0 ? `<div><div class="section-head"><h3>Not verified</h3></div><ul class="plain-list">${report.unverified.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>` : ''}
          <div><div class="section-head"><h3>Changed files</h3><span class="tiny muted">${changedFiles.length}</span></div>${changedFiles.length === 0 ? '<p class="small muted">No source files changed.</p>' : `<ul class="plain-list">${changedFiles.map((file) => `<li class="mono small">${escapeHtml(file)}</li>`).join('')}</ul>`}</div>
          <div><div class="section-head"><h3>Proposed diff</h3><span class="tiny muted">captured from the server workspace</span></div>${renderDiff(remediation.diff ?? '')}</div>`}
      <div class="callout-grid">
        <div class="callout"><div class="callout-label">Scope integrity</div><div class="callout-value ${outOfScope.length===0 ? 'ok-text':'danger-text'} strong">${outOfScope.length===0 ? 'PASS' : 'FAIL'}</div><div class="tiny muted" style="margin-top:4px">${outOfScope.length===0 ? 'No out-of-scope source changes' : escapeHtml(outOfScope.join(', '))}</div></div>
        <div class="callout"><div class="callout-label">Patch integrity</div><div class="callout-value ${patchDigest ? 'ok-text':'warn-text'} strong">${patchDigest ? 'RECORDED' : 'MISSING'}</div><div class="tiny muted" style="margin-top:4px">${patchDigest ? `sha256 ${escapeHtml(patchDigest.slice(0,16))}…` : 'No verified patch digest recorded'}</div></div>
        <div class="callout"><div class="callout-label">Agent</div><div class="callout-value small mono">${escapeHtml(String((runMeta?.agentCmd ?? remediation.agent_cmd ?? 'n/a'))).slice(0,60)}</div><div class="tiny muted" style="margin-top:4px">model/provider: ${escapeHtml(String((input.repo as any).agent_model ?? (input.repo as any).agent_provider ?? 'see command'))}</div></div>
      </div>
      <details class="disclosure"><summary>Execution events (${events.length})</summary><div class="disclosure-body">${events.length===0 ? '<p class="small muted">No execution events recorded.</p>' : `<div class="table-wrap"><table><thead><tr><th>#</th><th>Time</th><th>Event</th><th>Actor</th><th>Status</th><th>Command</th><th>Exit</th><th>ms</th></tr></thead><tbody>${events.map((e)=>`<tr><td class="mono tiny">${e.seq}</td><td class="tiny muted">${escapeHtml(formatTime(e.created_at))}</td><td class="mono tiny">${escapeHtml(e.event_type)}</td><td class="tiny">${escapeHtml(e.actor)}</td><td class="tiny">${escapeHtml(e.status ?? '')}</td><td class="mono tiny">${escapeHtml((e.command ?? '').slice(0,80))}</td><td class="tiny">${e.exit_code === null ? '' : String(e.exit_code)}</td><td class="tiny">${e.duration_ms === null ? '' : String(e.duration_ms)}</td></tr>`).join('')}</tbody></table></div>`}</div></details>
      <div class="actions-row">
        <form method="post" action="/changes/${escapeHtml(drift.id)}/remediate" class="inline">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-sm" type="submit" ${input.activeRemediateJob || remediation.status === 'running' || !input.agentConfigured ? 'disabled' : ''}>${input.activeRemediateJob || remediation.status === 'running' ? 'Remediation running' : 'Re-run remediation'}</button></form>
        ${remediation.status === 'proven' ? `<span class="hint">${repo.source === 'github' ? 'A proven fix is required before a pull request can be opened.' : 'The fix is applied to the local working tree. Commit or reset it before re-running remediation.'}</span>` : ''}
      </div>
    </div>
  </section>`;
}

function pullRequestPanel(input: ChangeDetailInput): string {
  const { pullRequest, remediation, repo, drift } = input;
  if (!pullRequest) {
    const ready = remediation?.status === 'proven';
    return `<section class="panel">
      <div class="panel-head"><h2>Pull request</h2>${badge('not created', 'neutral')}</div>
      <div class="panel-body">
        ${repo.source !== 'github'
          ? `<p class="notice small">This repository is connected as a local checkout. A pull request needs a GitHub-connected repository with an App installation.</p>`
          : ready
            ? `<p class="small muted" style="margin-bottom:12px">The remediation is proven. DriftLock will create a new branch, commit only the changed files, and open a <span class="strong">draft</span> pull request. It never merges or deploys.</p>
               <form method="post" action="/changes/${escapeHtml(drift.id)}/pull-request" data-confirm="Open a draft pull request on GitHub for this verified fix?">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-primary" type="submit" ${input.activePrJob || !input.canOpenPullRequest ? 'disabled' : ''}>Open draft pull request</button></form>
               ${!input.canOpenPullRequest ? '<p class="hint" style="margin-top:8px">GitHub App is not configured on this server.</p>' : ''}`
            : `<p class="notice small">Unavailable until the remediation is <span class="strong">proven</span>.</p>`}
      </div>
    </section>`;
  }

  return `<section class="panel">
    <div class="panel-head"><h2>Pull request</h2><div class="actions-row">${badge(pullRequest.status, pullRequest.status === 'created' ? 'ok' : pullRequest.status === 'failed' ? 'danger' : 'info')}${pullRequest.state ? badge(pullRequest.state, pullRequest.state === 'merged' ? 'ok' : 'neutral') : ''}</div></div>
    <div class="panel-body stack">
      ${pullRequest.error ? `<p class="notice notice-danger small">${escapeHtml(pullRequest.error)}</p>` : ''}
      <dl class="kv">
        <dt>Pull request</dt><dd>${pullRequest.url && pullRequest.number ? `<a href="${escapeHtml(pullRequest.url)}" target="_blank" rel="noreferrer noopener">#${pullRequest.number}</a>` : '<span class="muted">not created</span>'}</dd>
        <dt>Branch</dt><dd class="mono small">${escapeHtml(pullRequest.branch ?? '—')}</dd>
        <dt>Title</dt><dd>${escapeHtml(pullRequest.title ?? '—')}</dd>
        <dt>Updated</dt><dd>${escapeHtml(timeAgo(pullRequest.updated_at))}</dd>
      </dl>
      ${pullRequest.status === 'created' ? `<div class="actions-row"><form method="post" action="/changes/${escapeHtml(drift.id)}/refresh-pr" class="inline">${input.csrf ? `<input type="hidden" name="_csrf" value="${escapeHtml(input.csrf)}">` : ''}<button class="btn btn-sm" type="submit" ${input.activePrJob ? 'disabled' : ''}>Refresh PR status</button></form><span class="hint">Merging is always a human action in GitHub.</span></div>` : ''}
    </div>
  </section>`;
}

export function renderChangeDetail(input: ChangeDetailInput): string {
  const event = parseChangeEvent(input.drift.payload);
  const headline = driftHeadline(input.drift);
  const fieldCount = parseImpacts(input.drift.impacts).length;
  const fieldName = parseImpacts(input.drift.impacts)[0]?.field.path ?? event?.drift[0]?.path ?? null;

  return `${pageHeader({
    title: headline,
    breadcrumb: `<a href="/repos">Repositories</a><span>/</span><a href="/repos/${escapeHtml(input.repo.id)}">${escapeHtml(input.repo.full_name)}</a><span>/</span><a href="/changes">API changes</a>`,
    subtitle: `${escapeHtml(input.drift.provider)} · detected ${escapeHtml(formatTime(input.drift.detected_at))} · ${fieldCount} deterministic call-site match${fieldCount === 1 ? '' : 'es'}`,
    actions: `<div class="actions-row">${severityBadge(input.drift.severity)}${classificationBadge(input.investigation?.classification ?? null)}${input.remediation ? remediationStatusBadge(input.remediation.status) : ''}${input.pullRequest?.url ? `<a class="btn btn-sm" href="${escapeHtml(input.pullRequest.url)}" target="_blank" rel="noreferrer noopener">PR #${input.pullRequest.number ?? ''}</a>` : ''}</div>`,
  })}
  ${input.activeInvestigateJob ? jobPanel(input.activeInvestigateJob.id, 'Investigation') : ''}
  ${input.activeRemediateJob ? jobPanel(input.activeRemediateJob.id, 'Remediation + proof') : ''}
  ${input.activePrJob ? jobPanel(input.activePrJob.id, 'Pull request') : ''}
  <div class="detail-grid">
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>What changed upstream</h2><span class="tiny muted">${event ? event.drift.length : 0} field change${event && event.drift.length === 1 ? '' : 's'} · from ${escapeHtml(input.drift.source_kind)}</span></div>
        <div class="panel-body">${changeRows(input.drift)}</div>
      </section>
      ${impactsPanel(input.drift)}
      ${investigationPanel(input)}
      ${remediationPanel(input)}
      ${pullRequestPanel(input)}
      ${evidencePanel(input.drift)}
    </div>
    <div class="stack">
      <section class="panel">
        <div class="panel-head"><h2>Facts</h2></div>
        <div class="panel-body"><dl class="kv">
          <dt>Repository</dt><dd><a href="/repos/${escapeHtml(input.repo.id)}">${escapeHtml(input.repo.full_name)}</a></dd>
          <dt>Provider</dt><dd>${escapeHtml(input.drift.provider)}</dd>
          <dt>Resolved contract</dt><dd class="mono small">${(() => { const d=input.discovery as any; const sel=Array.isArray(d?.selected)?d.selected.find((x:any)=>String(x.provider).toLowerCase()===input.drift.provider.toLowerCase()):null; return sel ? `${escapeHtml(String(sel.label||''))} (${escapeHtml(String(sel.resolution||''))})` : '<span class="muted">see repo discovery</span>'; })()}</dd>
          <dt>Source</dt><dd class="mono small">${escapeHtml(input.drift.source_id)}</dd>
          <dt>Severity</dt><dd>${severityBadge(input.drift.severity)}</dd>
          <dt>Detected</dt><dd>${escapeHtml(formatTime(input.drift.detected_at))}</dd>
          <dt>Field</dt><dd class="mono small">${escapeHtml(fieldName ?? 'n/a')}</dd>
        </dl></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>How trust is decided</h2></div>
        <div class="panel-body small muted" style="display:grid;gap:9px">
          <div><span class="provenance provenance-verified">deterministic</span><div style="margin-top:3px">The field diff, the matched file and line, and the proof gates are computed by code.</div></div>
          <div><span class="provenance provenance-inferred">inferred</span><div style="margin-top:3px">The classification and summary come from an external agent. Nothing here is taken on trust.</div></div>
          <div><span class="provenance provenance-unverified">unverified</span><div style="margin-top:3px">Any claim DriftLock could not check against the repository or the gates.</div></div>
        </div>
      </section>
      ${event ? `<section class="panel"><div class="panel-head"><h2>Citations from the provider</h2></div><div class="panel-body">${event.citations.length === 0 ? '<p class="small muted">The source did not expose structured citations.</p>' : `<ul class="plain-list">${event.citations.slice(0, 10).map((citation) => `<li><a class="mono tiny" href="${escapeHtml(citation)}" target="_blank" rel="noreferrer noopener">${escapeHtml(citation)}</a></li>`).join('')}</ul>`}</div></section>` : ''}
    </div>
  </div>`;
}

export { fieldTail };
