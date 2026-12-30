import { useState, type ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { ActionResponse, ChangeDetailResponse, JobDto } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { cleanText } from '../hooks/format.ts';
import { useJobWatch, waitForJob } from '../hooks/useJobWatch.ts';
import { bump, bumpSoon, showFlash, useAppState } from '../state/store.ts';
import { Button, KeyValue, LoadingBlock, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';
import { ClassChip, Provenance, RemediationChip, SeverityChip, StatusChip } from '../components/StatusChip.tsx';
import { DriftSignal } from '../components/DriftSignal.tsx';
import { DiffViewer, GateList, ImpactList } from '../components/TechSurfaces.tsx';
import { PixelMark } from '../components/PixelMark.tsx';

/**
 * One detected change.
 *
 * The screen is a pipeline, read top to bottom: what the provider changed,
 * which code reads it, what the investigation concluded, what the fix did,
 * whether the gates passed, and where the pull request is. The primary action
 * is always the next step in that pipeline.
 */

/** The primary action offered for the current state of the change. */
interface PrimaryAction {
  act: string;
  label: string;
}

export function ChangeDetailPage({ id }: { id: string }): ReactNode {
  const { tick } = useAppState();
  const [bannerText, setBannerText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const detailUrl = `/api/v1/changes/${encodeURIComponent(id)}`;
  const { data, error } = useAsync(() => api<ChangeDetailResponse>(detailUrl), [tick, id]);

  const activeJob = data?.activeJob ?? null;
  const jobLabel = activeJob ? (activeJob.type || 'job').replace(/_/g, ' ') : '';
  const jobInitial = activeJob
    ? `${jobLabel}: ${activeJob.message || activeJob.status}${activeJob.progress ? ` (${activeJob.progress}%)` : ''}`
    : null;
  const onJobDone = (job: JobDto): void => {
    if (job.status === 'failed') showFlash(`Background step failed: ${job.error || 'unknown error'}`, 'danger');
    bumpSoon();
  };
  const watchedJobText = useJobWatch(activeJob?.id ?? null, jobLabel, jobInitial, onJobDone);
  const banner = bannerText ?? watchedJobText;

  /** POST an action endpoint, then follow its job while it runs. */
  const triggerAction = async (action: string, label: string): Promise<void> => {
    setBannerText(`${label}…`);
    const res = await api<ActionResponse>(`${detailUrl}/${action}`, { method: 'POST', body: {} });
    if (res && res.pullRequest) return;
    if (res && res.jobId) await waitForJob(res.jobId, label, setBannerText);
  };

  /** Run investigate, remediate, create-pr, fetching detail between steps. */
  const runAuto = async (): Promise<ChangeDetailResponse> => {
    let detail = await api<ChangeDetailResponse>(detailUrl);
    if (
      !detail.ai.investigation ||
      detail.ai.investigation.status === 'failed' ||
      detail.ai.investigation.classification === 'potentially_affected'
    ) {
      await triggerAction('investigate', 'Investigation');
      detail = await api<ChangeDetailResponse>(detailUrl);
    }
    if (detail.ai.investigation && detail.ai.investigation.classification === 'affected') {
      if (!detail.remediation || detail.remediation.status !== 'proven') {
        await triggerAction('remediate', 'Preparing and testing the fix');
        detail = await api<ChangeDetailResponse>(detailUrl);
      }
      if (
        detail.remediation &&
        detail.remediation.status === 'proven' &&
        detail.repo.source === 'github' &&
        !(detail.pullRequest && detail.pullRequest.url)
      ) {
        await triggerAction('create-pr', 'Creating the draft pull request');
        detail = await api<ChangeDetailResponse>(detailUrl);
      }
    }
    return detail;
  };

  const onAction = (action: string): void => {
    setBusy(true);
    void (async () => {
      try {
        let result: ChangeDetailResponse | null = null;
        if (action === 'auto') {
          result = await runAuto();
        } else if (action === 'refresh-pr') {
          await triggerAction('refresh-pr', 'Refreshing pull request status');
          result = await api<ChangeDetailResponse>(detailUrl);
        } else {
          await triggerAction(
            action,
            action === 'investigate'
              ? 'Investigation'
              : action === 'remediate'
                ? 'Preparing and testing the fix'
                : 'Working',
          );
        }
        bump();
        if (action === 'auto' && result) {
          const inv = result.ai.investigation;
          if (inv && inv.classification === 'affected' && result.remediation && result.remediation.status === 'proven') {
            showFlash(
              result.pullRequest && result.pullRequest.url
                ? 'Fix proven and draft pull request created.'
                : result.repo && result.repo.source === 'github'
                  ? 'Fix proven.'
                  : 'Fix proven. Review the patch below.',
              'ok',
            );
          } else if (inv && inv.classification === 'not_affected') {
            showFlash('Investigation found that your code is not affected.', 'ok');
          } else if (inv && inv.classification === 'potentially_affected') {
            showFlash('Investigation could not confirm impact. Review the code references below.', 'info');
          } else if (result.remediation && result.remediation.status && result.remediation.status !== 'proven') {
            showFlash('Fix did not pass all checks yet. See details below.', 'danger');
          } else {
            showFlash('Done.', 'ok');
          }
        } else {
          showFlash('Done.', 'ok');
        }
      } catch (err) {
        showFlash(err instanceof Error ? err.message : String(err) || 'Action failed.', 'danger');
        bump();
      } finally {
        setBannerText(null);
        setBusy(false);
      }
    })();
  };

  if (error) {
    return (
      <Notice tone="danger" role="alert">
        {error.message}
      </Notice>
    );
  }
  if (!data) {
    return (
      <Panel className="shadow-[var(--shadow-1)]">
        <LoadingBlock rows={6} label="Loading change" />
      </Panel>
    );
  }

  const d = data.drift;
  const impacts = data.deterministic.impacts || [];
  const inv = data.ai.investigation;
  const rem = data.remediation;
  const pr = data.pullRequest;
  const agentReady = data.agentConfigured === true;
  const isGithub = Boolean(data.repo && data.repo.source === 'github');
  const proven = Boolean(rem && rem.status === 'proven');
  const impactFiles = new Set(impacts.map((impact) => impact.file));

  const detected = d.detectedAt ? `${d.detectedAt.slice(0, 16).replace('T', ' ')} UTC` : '';

  // The primary action is the next step in the pipeline, never a generic run.
  let primary: PrimaryAction | null = null;
  let primaryTitle = '';
  let primaryHint = '';
  if (activeJob) {
    primary = null;
  } else if (proven) {
    if (!pr || !pr.url) {
      if (isGithub) {
        primary = { act: 'create-pr', label: 'Open draft pull request' };
        primaryTitle = 'The fix passed every check';
        primaryHint =
          'Open a draft pull request on GitHub so you can review the change there. Nothing is merged automatically.';
      } else {
        primaryTitle = 'The fix passed every check';
        primaryHint =
          'Review the patch below. This is a local folder, so Inifore does not open a pull request. Connect the project through GitHub when you want a draft PR.';
      }
    } else {
      primaryTitle = 'Draft pull request created';
      primaryHint = 'Review it on GitHub when you are ready. Merging stays a human action.';
    }
  } else if (inv && inv.classification === 'affected') {
    if (agentReady) {
      primary = { act: 'auto', label: rem && rem.status === 'failed' ? 'Try the fix again' : 'Fix it automatically' };
      primaryTitle = 'This change affects your code';
      primaryHint =
        'Inifore will prepare a fix, run the project tests, and only mark it ready if every check passes. You can leave this page while it works.';
    } else {
      primaryTitle = 'This change affects your code';
      primaryHint = 'No agent is configured yet. Set one up in Settings, then come back to prepare a fix.';
    }
  } else if (inv && inv.classification === 'potentially_affected') {
    if (agentReady) {
      primary = { act: 'auto', label: 'Investigate again' };
      primaryTitle = 'Inifore is not sure yet';
      primaryHint =
        'The first investigation could not confirm whether this matters. Review the code references below or run the investigation again.';
    } else {
      primaryTitle = 'Inifore is not sure yet';
      primaryHint = 'Review the code references below. Set up an agent in Settings to investigate further.';
    }
  } else if (inv && inv.classification === 'not_affected') {
    primaryTitle = 'No fix needed';
    primaryHint = 'The investigation found that this change does not affect your code.';
  } else if (agentReady) {
    primary = {
      act: 'auto',
      label: inv && inv.status === 'failed' ? 'Try investigation again' : 'Investigate this change',
    };
    primaryTitle = inv && inv.status === 'failed' ? 'Investigation did not finish' : 'Check whether this change affects your code';
    primaryHint =
      'Inifore will read the repository, explain what broke and why, and check every file reference before recommending a fix.';
  } else {
    primaryTitle = 'Check whether this change affects your code';
    primaryHint = 'No agent is configured yet. Set one up in Settings to investigate the impact and prepare a fix.';
  }

  const conflict = Boolean(inv && inv.classification === 'not_affected' && impacts.length > 0);

  const stages = [
    { id: 'provider' as const, label: 'provider changed', detail: 'detected' },
    { id: 'impact' as const, label: 'code affected', detail: 'matched' },
    { id: 'gates' as const, label: 'proof', detail: 'verified' },
  ];

  return (
    <>
      <nav className="mb-3 flex items-center gap-1.5 text-[11.5px] text-[var(--text-tertiary)]" aria-label="Breadcrumb">
        <a href="#/repos" className="no-underline hover:text-[var(--text-primary)]">Repositories</a>
        <span aria-hidden="true">/</span>
        <a href={`#/repos/${encodeURIComponent(data.repo.id)}`} className="no-underline hover:text-[var(--text-primary)]">
          {data.repo.fullName}
        </a>
        <span aria-hidden="true">/</span>
        <span className="text-[var(--text-secondary)]">Change</span>
      </nav>

      <PageHead
        title={d.headline}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <PixelMark name={d.provider} size={14} color="var(--data)" />
              {d.provider}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{d.sourceKind}</span>
            <span aria-hidden="true">·</span>
            <span>detected {detected}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{impacts.length} code reference{impacts.length === 1 ? '' : 's'}</span>
          </span>
        }
        actions={
          <>
            <SeverityChip severity={d.severity} />
            <ClassChip classification={d.classification} />
            {rem ? <RemediationChip status={rem.status} /> : null}
            {pr && pr.url ? (
              <Button size="sm" href={pr.url}>
                PR #{pr.number ?? ''}
              </Button>
            ) : null}
          </>
        }
      />

      {banner ? (
        <div className="mb-4" role="status" aria-live="polite">
          <Notice tone="info">
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-[7px] w-[7px] bg-[var(--data)]"
                style={{ animation: 'inifore-pulse 1.2s ease-in-out infinite' }}
              />
              {banner}
            </span>
          </Notice>
        </div>
      ) : null}

      {conflict ? (
        <div className="mb-4">
          <Notice tone="danger" role="alert">
            <span className="font-medium text-[var(--text-primary)]">Review this carefully.</span> The investigation said
            this change does not affect your code, but Inifore found {impacts.length} matching code reference
            {impacts.length === 1 ? '' : 's'}. Check the code affected below before trusting the conclusion.
          </Notice>
        </div>
      ) : null}

      {/* The pipeline overview. One glance shows where this change stands. */}
      <Panel className="mb-6 shadow-[var(--shadow-1)]">
        <div className="flex flex-wrap items-center justify-between gap-4 p-3.5">
          <DriftSignal stages={stages} hasImpact={impacts.length > 0} proven={proven} onReplay={() => undefined} />
          <div className="flex items-center gap-2">
            {primary ? (
              <Button variant="primary" size="lg" disabled={busy} onClick={() => onAction(primary.act)}>
                {primary.label}
              </Button>
            ) : null}
          </div>
        </div>
        {primaryTitle ? (
          <div className="border-t border-[var(--border-hairline)] px-3.5 py-2.5">
            <p className="text-[12.5px] font-medium text-[var(--text-primary)]">{primaryTitle}</p>
            <p className="mt-0.5 max-w-[78ch] text-[12px] leading-[1.6] text-[var(--text-tertiary)]">{primaryHint}</p>
          </div>
        ) : null}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Impact on this repository"
              meta={`${impacts.length} matched field${impacts.length === 1 ? '' : 's'}`}
              actions={<Provenance kind="measured">matched by code</Provenance>}
            />
            <ImpactList impacts={impacts} />
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Investigation"
              actions={
                inv ? (
                  <span className="flex items-center gap-2">
                    <ClassChip classification={inv.classification} />
                    <StatusChip label={inv.status} tone={inv.status === 'succeeded' ? 'success' : inv.status === 'failed' ? 'danger' : 'neutral'} />
                  </span>
                ) : (
                  <StatusChip label="not started" tone="neutral" />
                )
              }
            />
            <div className="p-4">
              {inv ? (
                <>
                  <p className="max-w-[76ch] text-[13px] leading-[1.65] text-[var(--text-secondary)]">
                    {inv.summary || 'The investigation recorded no summary.'}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <span className="text-[11.5px] text-[var(--text-tertiary)]">
                      confidence {inv.confidence || 'unknown'}
                    </span>
                    <Provenance kind="inferred">agent conclusion</Provenance>
                    {agentReady ? (
                      <Button size="sm" disabled={busy} onClick={() => onAction('investigate')}>
                        Re-run investigation
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <p className="max-w-[76ch] text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
                    {agentReady
                      ? 'Investigation asks the configured agent to read this repository and classify the real impact. Inifore verifies every cited file before trusting it.'
                      : 'No agent is configured yet. Set one up in Settings to investigate and explain the impact.'}
                  </p>
                  {!agentReady ? (
                    <div className="mt-3">
                      <Button size="sm" href="#/settings">
                        Set up agent
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Fix and proof"
              actions={rem ? <RemediationChip status={rem.status} /> : <StatusChip label="not started" tone="neutral" />}
            />
            {rem ? (
              <>
                {rem.error ? (
                  <div className="p-4 pb-0">
                    <Notice tone="danger" role="alert">
                      {rem.error}
                    </Notice>
                  </div>
                ) : null}
                <div className="border-b border-[var(--border-hairline)]">
                  <GateList gates={rem.gates ?? []} integrityPreserved={rem.integrityPreserved} />
                </div>
                {rem.changedFiles && rem.changedFiles.length ? (
                  <div className="border-b border-[var(--border-hairline)] px-4 py-3">
                    <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                      changed files
                    </div>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
                      {rem.changedFiles.map((file) => (
                        <li key={file} className="font-mono text-[12px]">
                          {impactFiles.has(file) ? (
                            <>
                              <a
                                href="#impact"
                                onClick={(event) => {
                                  event.preventDefault();
                                  document.getElementById('impact')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                }}
                                className="text-[var(--data)] no-underline hover:underline"
                              >
                                {file}
                              </a>
                              <span className="ml-1.5 text-[10px] uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                                impacted
                              </span>
                            </>
                          ) : (
                            <span className="text-[var(--text-secondary)]">{file}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {rem.diff ? (
                  <DiffViewer diff={rem.diff} />
                ) : (
                  <p className="px-4 py-3 text-[12.5px] text-[var(--text-tertiary)]">No patch was captured.</p>
                )}
              </>
            ) : (
              <div className="p-4">
                <p className="max-w-[76ch] text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
                  Once the investigation confirms that this change affects your code, Inifore can prepare a fix and
                  verify it with the project tests. Nothing is changed unless the checks pass.
                </p>
              </div>
            )}
          </Panel>
        </div>

        <div className="grid content-start gap-4">
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Summary" />
            <div className="p-4">
              <KeyValue
                items={[
                  [
                    'What changed',
                    <span key="w">
                      {cleanText(d.changeLine, 140)}{' '}
                      <Provenance kind="measured">from the provider</Provenance>
                    </span>,
                  ],
                  [
                    'Why it matters',
                    <span key="w">
                      {impacts.length === 0
                        ? 'No call site in this repository reads the changed field.'
                        : `Your code reads the changed field at ${impacts.length} call site${impacts.length === 1 ? '' : 's'}.`}{' '}
                      <Provenance kind="measured">matched by code</Provenance>
                    </span>,
                  ],
                  ['Repository', <span key="r" className="font-mono">{data.repo.fullName}</span>],
                  ['Source kind', <span key="s" className="font-mono">{d.sourceKind}</span>],
                  ['Detected', <span key="d">{detected}</span>],
                  [
                    'Investigation',
                    inv ? (
                      <span key="i" className="flex flex-wrap items-center gap-2">
                        <ClassChip classification={inv.classification} />
                        <Provenance kind="inferred">agent conclusion</Provenance>
                      </span>
                    ) : (
                      <span key="i" className="text-[var(--text-tertiary)]">Not investigated yet</span>
                    ),
                  ],
                  [
                    'Fix and proof',
                    rem ? (
                      <span key="f" className="flex flex-wrap items-center gap-2">
                        <RemediationChip status={rem.status} />
                        {rem.proven ? <Provenance kind="measured">all gates passed</Provenance> : null}
                      </span>
                    ) : (
                      <span key="f" className="text-[var(--text-tertiary)]">Not started</span>
                    ),
                  ],
                  [
                    'Pull request',
                    pr && pr.url ? (
                      <span key="p" className="flex flex-wrap items-center gap-2">
                        <a
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-[var(--accent-text)] no-underline hover:underline"
                        >
                          Draft pull request #{pr.number ?? ''}
                        </a>
                      </span>
                    ) : proven ? (
                      <span key="p" className="text-[var(--text-tertiary)]">
                        {isGithub ? 'Ready to open a draft pull request.' : 'Local folder, no pull request.'}
                      </span>
                    ) : (
                      <span key="p" className="text-[var(--text-tertiary)]">
                        Not created. A proven fix is required first.
                      </span>
                    ),
                  ],
                ]}
              />
            </div>
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Pull request"
              actions={pr ? <StatusChip label={pr.state || pr.status} tone={pr.state === 'open' ? 'info' : 'neutral'} /> : <StatusChip label="not created" tone="neutral" />}
            />
            {pr && pr.url ? (
              <div className="p-4">
                <KeyValue
                  items={[
                    [
                      'Pull request',
                      <a
                        key="pr"
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-[var(--accent-text)] no-underline hover:underline"
                      >
                        #{pr.number ?? ''} on GitHub
                      </a>,
                    ],
                    ['Branch', <span key="b" className="font-mono">{pr.branch || '—'}</span>],
                    ['Title', <span key="t">{pr.title || '—'}</span>],
                  ]}
                />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Button size="sm" disabled={busy} onClick={() => onAction('refresh-pr')}>
                    Refresh status
                  </Button>
                  <span className="text-[11.5px] text-[var(--text-tertiary)]">Merging stays a human action in GitHub.</span>
                </div>
              </div>
            ) : (
              <div className="p-4">
                <p className="text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
                  {isGithub
                    ? 'Available only after a proven fix. Inifore creates a branch and opens a draft pull request. It never merges or deploys.'
                    : 'This repository is a local folder, so Inifore will not open a pull request. The verified patch is shown above. Connect the project through GitHub to open a draft PR.'}
                </p>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
