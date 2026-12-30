import { useState, type ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { EndpointsResponse, RepoDetailResponse } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { cleanText, timeAgo } from '../hooks/format.ts';
import { navigate } from '../hooks/useHashRoute.ts';
import { useJobWatch } from '../hooks/useJobWatch.ts';
import { bumpSoon, showFlash, useAppState } from '../state/store.ts';
import { Button, EmptyState, KeyValue, LoadingBlock, Notice, PageHead, Panel, SectionHead, StatFigure } from '../components/AppUi.tsx';
import { ClassChip, SeverityChip, StatusChip } from '../components/StatusChip.tsx';
import { PixelMark, SourceKindMark } from '../components/PixelMark.tsx';
import { errorMessage } from '../components/ui.tsx';

/** Input styling shared by every field on this page. */
const INPUT =
  'h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-inset)] px-2.5 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)]';
const MONO_INPUT = `${INPUT} font-mono`;
const LABEL = 'mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]';
const HINT = 'mt-1.5 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]';

/**
 * One repository.
 *
 * The watch surface for a single codebase: which provider sources are being
 * checked, what discovery found, what changed recently, and the project
 * settings that control how a fix is verified.
 */
export function RepoDetailPage({ repoId }: { repoId: string }): ReactNode {
  const { tick } = useAppState();
  const [endpointResult, setEndpointResult] = useState<EndpointsResponse | null>(null);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const { data, error } = useAsync(
    () => api<RepoDetailResponse>(`/api/v1/repos/${encodeURIComponent(repoId)}`),
    [tick, repoId],
  );

  const onJobDone = (job: { status: string; error: string | null }): void => {
    if (job.status === 'succeeded') showFlash('Sync finished.', 'ok');
    else if (job.status === 'failed') showFlash(`Sync failed: ${job.error || 'unknown error'}`, 'danger');
    bumpSoon();
  };

  const activeJob = data?.activeJob ?? null;
  const jobLabel = activeJob ? (activeJob.type || 'sync').replace(/_/g, ' ') : '';
  const jobInitial = activeJob
    ? `${jobLabel}: ${activeJob.message || activeJob.status}${activeJob.progress ? ` (${activeJob.progress}%)` : ''}`
    : null;
  const jobText = useJobWatch(activeJob?.id ?? null, jobLabel, jobInitial, onJobDone);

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
        <LoadingBlock rows={6} label="Loading repository" />
      </Panel>
    );
  }

  const repo = data.repo;
  const rs = data.settings;
  const sources = data.sources;
  const discovery = data.discovery;
  const neverSynced = !repo.lastSyncedAt;
  const refresh = bumpSoon;

  return (
    <>
      <nav className="mb-3 flex items-center gap-1.5 text-[11.5px] text-[var(--text-tertiary)]" aria-label="Breadcrumb">
        <a href="#/repos" className="no-underline hover:text-[var(--text-primary)]">Repositories</a>
        <span aria-hidden="true">/</span>
        <span className="text-[var(--text-secondary)]">{repo.fullName}</span>
      </nav>

      <PageHead
        title={repo.fullName}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{repo.source === 'github' ? 'GitHub repository' : 'Local folder'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{repo.defaultBranch || 'main'}</span>
            <span aria-hidden="true">·</span>
            <span>last sync {timeAgo(repo.lastSyncedAt)}</span>
          </span>
        }
        actions={
          <Button
            variant="primary"
            id="sync-btn"
            onClick={() => {
              void (async () => {
                try {
                  await api(`/api/v1/repos/${encodeURIComponent(repo.id)}/sync`, { method: 'POST', body: {} });
                  showFlash('Sync started. It keeps running even if you close this page.', 'info');
                  refresh();
                } catch (err) {
                  showFlash(errorMessage(err), 'danger');
                }
              })();
            }}
          >
            Sync now
          </Button>
        }
      />

      {jobText ? (
        <div className="mb-6 shadow-[var(--shadow-1)]" role="status" aria-live="polite">
          <Notice tone="info">{jobText}</Notice>
        </div>
      ) : null}

      {repo.lastSyncError ? (
        <div className="mb-6 shadow-[var(--shadow-1)]">
          <Notice tone="warning" role="alert">
            Last sync reported: {repo.lastSyncError}
          </Notice>
        </div>
      ) : null}

      {neverSynced && !activeJob ? (
        <div className="mb-6 shadow-[var(--shadow-1)]">
          <Notice tone="info">
            <span className="font-medium text-[var(--text-primary)]">Ready for the first scan.</span> Inifore scans this
            codebase, finds API providers and call sites automatically, and stores a baseline to compare against. You
            do not need to enter endpoints by hand.
          </Notice>
        </div>
      ) : null}

      <Panel className="mb-6 shadow-[var(--shadow-1)]">
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 p-4 sm:grid-cols-4">
          <StatFigure value={repo.providers.length} label="Providers watched" />
          <StatFigure value={repo.changes} label="Changes found" />
          <StatFigure
            value={repo.breaking}
            label="Breaking"
            tone={repo.breaking ? 'danger' : 'neutral'}
          />
          <StatFigure
            value={repo.monitoring ? 'Active' : 'Paused'}
            label="Monitoring"
            tone={repo.monitoring ? 'success' : 'warning'}
          />
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Provider sources"
              meta="what Inifore watches"
              actions={
                discovery?.providers.length ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {discovery.providers.map((provider) => (
                      <span
                        key={provider}
                        className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] px-1.5 py-[2px]"
                      >
                        <PixelMark name={provider} size={12} color="var(--data)" />
                        <span className="text-[11px] text-[var(--text-secondary)]">{provider}</span>
                      </span>
                    ))}
                  </span>
                ) : null
              }
            />

            {discovery && discovery.unresolved.length ? (
              <div className="border-b border-[var(--border-hairline)] p-4">
                <Notice tone="warning">
                  Could not automatically find a source for{' '}
                  {discovery.unresolved.map((entry, index) => (
                    <span key={`${entry.provider}-${index}`}>
                      {index > 0 ? ', ' : ''}
                      <span className="font-medium text-[var(--text-primary)]">{entry.provider}</span>
                      {entry.reason ? ` (${entry.reason})` : ''}
                    </span>
                  ))}
                  . Add a source URL below, or declare it in the project config.
                </Notice>
              </div>
            ) : null}

            {discovery && discovery.warnings.length ? (
              <details className="group border-b border-[var(--border-hairline)]">
                <summary className="inline-flex min-h-10 cursor-pointer list-none items-center px-4 text-[12px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]">
                  <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
                    ›
                  </span>
                  Discovery notes ({discovery.warnings.length})
                </summary>
                <ul className="space-y-1.5 px-4 pb-3 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                  {discovery.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </details>
            ) : null}

            {sources.length === 0 ? (
              <EmptyState
                label="No provider sources yet"
                body={
                  neverSynced
                    ? 'Run Sync now to detect providers automatically.'
                    : 'The last scan did not find any automatic sources. Add one below if needed.'
                }
              />
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {sources.map((source) => (
                  <li
                    key={source.id}
                    className="grid gap-1.5 px-4 py-2.5 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <PixelMark name={source.provider} size={14} color="var(--data)" />
                        <span className="text-[12.5px] font-medium text-[var(--text-primary)]">{source.provider}</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                          <SourceKindMark kind={source.kind} size={10} />
                          {source.kind}
                        </span>
                        <StatusChip
                          label={source.origin === 'registry' ? 'auto' : 'added'}
                          tone={source.origin === 'registry' ? 'neutral' : 'info'}
                        />
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-tertiary)]" title={source.url}>
                        {source.url}
                      </div>
                      {source.label ? (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--text-tertiary)]">{source.label}</div>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        void (async () => {
                          try {
                            await api(
                              `/api/v1/repos/${encodeURIComponent(repo.id)}/sources/${encodeURIComponent(source.id)}`,
                              { method: 'DELETE' },
                            );
                            showFlash('Source removed.', 'ok');
                            refresh();
                          } catch (err) {
                            showFlash(errorMessage(err), 'danger');
                          }
                        })();
                      }}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <details className="group border-t border-[var(--border-hairline)]">
              <summary className="inline-flex min-h-10 cursor-pointer list-none items-center px-4 text-[12px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]">
                <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
                  ›
                </span>
                Add or change a source manually
              </summary>
              <div className="border-t border-[var(--border-hairline)] p-4">
                <form
                  id="source-form"
                  className="grid gap-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    void (async () => {
                      try {
                        await api(`/api/v1/repos/${encodeURIComponent(repo.id)}/sources`, {
                          method: 'POST',
                          body: {
                            url: String(form.get('url') ?? '').trim(),
                            provider: String(form.get('provider') ?? '').trim(),
                            kind: String(form.get('kind') ?? 'spec'),
                            label: String(form.get('label') ?? '').trim(),
                          },
                        });
                        showFlash('Source added. The next sync will check it.', 'ok');
                        refresh();
                      } catch (err) {
                        showFlash(errorMessage(err), 'danger');
                      }
                    })();
                  }}
                >
                  <div className="sm:col-span-2">
                    <label htmlFor="src-url" className={LABEL}>
                      Source URL
                    </label>
                    <input
                      id="src-url"
                      name="url"
                      type="url"
                      required
                      placeholder="https://example.com/openapi.json"
                      className={MONO_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="src-provider" className={LABEL}>
                      Provider
                    </label>
                    <input id="src-provider" name="provider" type="text" required placeholder="Stripe" className={MONO_INPUT} />
                  </div>
                  <div>
                    <label htmlFor="src-kind" className={LABEL}>
                      Kind
                    </label>
                    <select id="src-kind" name="kind" defaultValue="spec" className={INPUT}>
                      <option value="spec">OpenAPI / spec</option>
                      <option value="changelog">Changelog</option>
                      <option value="docs">Docs</option>
                      <option value="release">Release notes</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="src-label" className={LABEL}>
                      Label
                    </label>
                    <input id="src-label" name="label" type="text" placeholder="openapi" className={MONO_INPUT} />
                  </div>
                  <div className="sm:col-span-2">
                    <Button type="submit">Add source</Button>
                  </div>
                </form>
              </div>
            </details>
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Recent changes"
              actions={
                <a href="#/changes" className="text-[11.5px] text-[var(--text-tertiary)] no-underline hover:text-[var(--text-primary)]">
                  All changes
                </a>
              }
            />
            {data.recentChanges.length === 0 ? (
              <EmptyState
                label="No provider changes detected yet"
                body="The stored baseline still matches the provider. A change appears here the moment the contract moves."
              />
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data.recentChanges.slice(0, 10).map((item) => (
                  <li
                    key={item.id}
                    className="grid gap-1.5 px-4 py-2.5 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                  >
                    <div className="min-w-0">
                      <a
                        href={`#/changes/${encodeURIComponent(item.id)}`}
                        className="block truncate text-[12.5px] font-medium text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
                      >
                        {item.headline}
                      </a>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--text-tertiary)]">
                        <span className="inline-flex items-center gap-1">
                          <PixelMark name={item.provider} size={12} color="var(--text-tertiary)" />
                          {item.provider}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{cleanText(item.changeLine, 80)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <SeverityChip severity={item.severity} />
                      <ClassChip classification={item.classification} />
                      <span className="text-[11px] text-[var(--text-tertiary)]">{timeAgo(item.detectedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Endpoints" meta="search detected API usage" />
            <div className="p-4">
              <form
                id="endpoint-form"
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = new FormData(event.currentTarget).get('q');
                  const q = typeof value === 'string' ? value.trim() : '';
                  void (async () => {
                    try {
                      const result = await api<EndpointsResponse>(
                        `/api/v1/repos/${encodeURIComponent(repo.id)}/endpoints?q=${encodeURIComponent(q)}`,
                      );
                      setEndpointResult(result);
                      setEndpointError(null);
                    } catch (err) {
                      setEndpointResult(null);
                      setEndpointError(errorMessage(err));
                    }
                  })();
                }}
              >
                <div className="min-w-[220px] flex-1">
                  <label htmlFor="ep-q" className={LABEL}>
                    Search
                  </label>
                  <input
                    id="ep-q"
                    name="q"
                    type="text"
                    placeholder="provider, URL, route, file"
                    autoComplete="off"
                    className={MONO_INPUT}
                  />
                </div>
                <Button type="submit">Search</Button>
              </form>
              <p className={HINT}>After the first sync, Inifore has already discovered these automatically.</p>

              {endpointError ? (
                <div className="mt-3">
                  <Notice tone="danger" role="alert">
                    {endpointError}
                  </Notice>
                </div>
              ) : endpointResult ? (
                endpointResult.total === 0 ? (
                  <p className="mt-3 text-[12.5px] text-[var(--text-tertiary)]">No endpoints matched.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                    {endpointResult.results.map((hit, index) => (
                      <li
                        key={`${hit.file}-${hit.line}-${index}`}
                        className="grid gap-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,auto)] sm:items-baseline sm:gap-4"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-[12px] text-[var(--data)]">
                            {hit.target || '(unknown)'}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-tertiary)]">{hit.detail}</div>
                        </div>
                        <span className="text-[11.5px] text-[var(--text-secondary)]">
                          {hit.provider || 'unresolved'}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--text-tertiary)]">
                          {hit.file}:{hit.line}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          </Panel>
        </div>

        <div className="grid content-start gap-4">
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Repository" />
            <div className="p-4">
              <KeyValue
                items={[
                  ['Name', <span key="n" className="font-mono">{repo.fullName}</span>],
                  ['Connection', <span key="c">{repo.source === 'github' ? 'GitHub repository' : 'Local folder'}</span>],
                  ['Branch', <span key="b" className="font-mono">{repo.defaultBranch || 'main'}</span>],
                  ['Sources', <span key="s" className="tabular-nums">{repo.sources}</span>],
                  ['Last sync', <span key="l">{timeAgo(repo.lastSyncedAt)}</span>],
                ]}
              />
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  id="mon-btn"
                  onClick={() => {
                    void (async () => {
                      try {
                        await api(`/api/v1/repos/${encodeURIComponent(repo.id)}/monitoring`, {
                          method: 'POST',
                          body: { monitoring: !repo.monitoring },
                        });
                        showFlash(repo.monitoring ? 'Monitoring paused.' : 'Monitoring resumed.', 'ok');
                        refresh();
                      } catch (err) {
                        showFlash(errorMessage(err), 'danger');
                      }
                    })();
                  }}
                >
                  {repo.monitoring ? 'Pause monitoring' : 'Resume monitoring'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  id="disc-btn"
                  onClick={() => {
                    if (
                      !window.confirm(
                        'Disconnect this repository? Stored evidence and change history are removed from the dashboard.',
                      )
                    ) {
                      return;
                    }
                    void (async () => {
                      try {
                        await api(`/api/v1/repos/${encodeURIComponent(repo.id)}`, { method: 'DELETE' });
                        showFlash('Repository disconnected.', 'ok');
                        navigate('/repos');
                      } catch (err) {
                        showFlash(errorMessage(err), 'danger');
                      }
                    })();
                  }}
                >
                  Disconnect
                </Button>
              </div>
            </div>
          </Panel>

          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Project settings" meta="how a fix is verified" />
            <div className="p-4">
              <form
                id="repo-settings-form"
                className="grid gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const field = (name: string): string => String(form.get(name) ?? '');
                  void (async () => {
                    try {
                      await api(`/api/v1/repos/${encodeURIComponent(repo.id)}/settings`, {
                        method: 'POST',
                        body: {
                          test_cmd: field('test_cmd'),
                          agent_cmd: field('agent_cmd'),
                          agent_provider: field('agent_provider'),
                          agent_model: field('agent_model'),
                          agent_timeout_ms: field('agent_timeout_ms'),
                          max_rounds: field('max_rounds'),
                          provider_override: field('provider_override'),
                          agent_api_key: field('agent_api_key'),
                        },
                      });
                      showFlash('Project settings saved.', 'ok');
                      refresh();
                    } catch (err) {
                      showFlash(errorMessage(err), 'danger');
                    }
                  })();
                }}
              >
                <div>
                  <label htmlFor="set-test" className={LABEL}>
                    Test command
                  </label>
                  <input
                    id="set-test"
                    name="test_cmd"
                    type="text"
                    defaultValue={rs.testCmd ?? ''}
                    placeholder="npm test"
                    className={MONO_INPUT}
                  />
                  <p className={HINT}>
                    Inifore runs this to prove a fix. Leave blank to use the server default. Use the project's own test
                    command.
                  </p>
                </div>

                <details className="group">
                  <summary className="inline-flex min-h-9 cursor-pointer list-none items-center text-[12px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]">
                    <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
                      ›
                    </span>
                    Advanced agent settings
                  </summary>
                  <div className="grid gap-3 pt-2">
                    <div>
                      <label htmlFor="set-agent" className={LABEL}>
                        Agent command (local override)
                      </label>
                      <input
                        id="set-agent"
                        name="agent_cmd"
                        type="text"
                        placeholder={rs.hasAgentCmd ? 'Override set' : 'opencode run'}
                        className={MONO_INPUT}
                      />
                      <p className={HINT}>Hosted AI in Settings is preferred. The stored command never returns to this page.</p>
                    </div>
                    <div>
                      <label htmlFor="set-provider" className={LABEL}>
                        Agent provider label
                      </label>
                      <input
                        id="set-provider"
                        name="agent_provider"
                        type="text"
                        defaultValue={rs.agentProvider ?? ''}
                        className={MONO_INPUT}
                      />
                    </div>
                    <div>
                      <label htmlFor="set-model" className={LABEL}>
                        Agent model label
                      </label>
                      <input
                        id="set-model"
                        name="agent_model"
                        type="text"
                        defaultValue={rs.agentModel ?? ''}
                        className={MONO_INPUT}
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="set-timeout" className={LABEL}>
                          Timeout (ms)
                        </label>
                        <input
                          id="set-timeout"
                          name="agent_timeout_ms"
                          type="number"
                          min={1000}
                          defaultValue={rs.agentTimeoutMs ?? ''}
                          placeholder="600000"
                          className={MONO_INPUT}
                        />
                      </div>
                      <div>
                        <label htmlFor="set-rounds" className={LABEL}>
                          Max rounds
                        </label>
                        <input
                          id="set-rounds"
                          name="max_rounds"
                          type="number"
                          min={1}
                          max={10}
                          defaultValue={rs.maxRounds ?? ''}
                          placeholder="2"
                          className={MONO_INPUT}
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="set-override" className={LABEL}>
                        Provider override URL
                      </label>
                      <input
                        id="set-override"
                        name="provider_override"
                        type="url"
                        defaultValue={rs.providerOverride ?? ''}
                        placeholder="https://…/openapi.json"
                        className={MONO_INPUT}
                      />
                    </div>
                    <div>
                      <label htmlFor="set-key" className={LABEL}>
                        API key (encrypted)
                      </label>
                      <input
                        id="set-key"
                        name="agent_api_key"
                        type="password"
                        autoComplete="new-password"
                        placeholder={rs.hasAgentApiKey ? 'Key stored, blank clears it' : 'No key stored'}
                        className={INPUT}
                      />
                    </div>
                  </div>
                </details>

                <div>
                  <Button type="submit">Save settings</Button>
                </div>
              </form>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
