import { useState, type ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { AvailableResponse, ConnectResponse, RepoDto, ReposResponse } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { timeAgo } from '../hooks/format.ts';
import { navigate } from '../hooks/useHashRoute.ts';
import { showFlash, useAppState } from '../state/store.ts';
import { Button, EmptyState, LoadingBlock, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';
import { StatusChip, SyncChip } from '../components/StatusChip.tsx';
import { PixelMark } from '../components/PixelMark.tsx';
import { errorMessage } from '../components/ui.tsx';

interface ReposPageData {
  repos: RepoDto[];
  available: AvailableResponse;
}

/**
 * Repositories.
 *
 * Two ways to connect: a folder on this computer, or a GitHub repository the
 * installation can reach. Connected projects are listed first, because that is
 * what the reader came for.
 */
export function ReposPage(): ReactNode {
  const { tick, health } = useAppState();
  const localReposEnabled = Boolean(health?.localReposEnabled);
  const githubApp = Boolean(health?.githubApp);
  const [msg, setMsg] = useState<string | null>(null);
  const { data, error } = useAsync<ReposPageData>(async () => {
    const list = await api<ReposResponse>('/api/v1/repos');
    const unavailable = (message: string): AvailableResponse => ({
      installations: [],
      repos: [],
      githubReady: true,
      signInRequired: false,
      error: message,
    });
    const available = githubApp
      ? await api<AvailableResponse>('/api/v1/repos/available').catch((err: unknown) =>
          unavailable(err instanceof Error ? err.message : String(err)),
        )
      : { installations: [], repos: [], githubReady: false, signInRequired: false, error: null };
    return { repos: list.repos ?? [], available };
  }, [tick, githubApp]);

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
        <LoadingBlock rows={5} label="Loading repositories" />
      </Panel>
    );
  }

  const { repos, available } = data;
  const connected = new Set(repos.map((repo) => repo.fullName));

  const connectAndSync = async (endpoint: string, body: Record<string, unknown>): Promise<void> => {
    try {
      const result = await api<ConnectResponse>(endpoint, { method: 'POST', body });
      try {
        await api(`/api/v1/repos/${encodeURIComponent(result.repoId)}/sync`, { method: 'POST', body: {} });
        showFlash(
          result.existed ? 'Repository connected. Refreshing it now…' : 'Connected. Scanning for API providers now…',
          'ok',
        );
      } catch (syncError) {
        showFlash(`Connected, but the first scan could not start: ${errorMessage(syncError)}`, 'danger');
      }
      navigate(`/repos/${encodeURIComponent(result.repoId)}`);
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };

  return (
    <>
      <PageHead
        title="Repositories"
        sub="Connect a project folder or a GitHub repository. Inifore finds the API providers in your code and checks their changes against real call sites."
      />

      {msg ? (
        <div className="mb-6 shadow-[var(--shadow-1)]">
          <Notice tone="danger" role="alert">
            {msg}
          </Notice>
        </div>
      ) : null}

      <Panel flush className="mb-6 shadow-[var(--shadow-1)]">
        <SectionHead title="Connected" meta={`${repos.length} repositories`} />
        {repos.length === 0 ? (
          <EmptyState
            label="No repositories connected"
            body="Connect a local folder or a GitHub repository below. Inifore scans it for provider usage and records a baseline of the fields your code reads."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {repos.map((repo) => (
              <li
                key={repo.id}
                className="grid gap-1.5 px-4 py-3 transition-colors hover:bg-[var(--surface-overlay)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
              >
                <div className="min-w-0">
                  <a
                    href={`#/repos/${encodeURIComponent(repo.id)}`}
                    className="block truncate text-[13px] font-medium text-[var(--text-primary)] no-underline hover:text-[var(--accent-text)]"
                  >
                    {repo.fullName}
                  </a>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--text-tertiary)]">
                    <span>{repo.source === 'github' ? 'GitHub' : 'Local folder'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{repo.defaultBranch || 'main'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{repo.monitoring ? 'monitoring' : 'paused'}</span>
                    {repo.lastSyncStatus && repo.lastSyncStatus !== 'ok' ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <SyncChip status={repo.lastSyncStatus} />
                      </>
                    ) : null}
                  </div>
                  {repo.providers.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {repo.providers.map((provider) => (
                        <span
                          key={provider}
                          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] px-1.5 py-[2px]"
                        >
                          <PixelMark name={provider} size={12} color="var(--data)" />
                          <span className="text-[11px] text-[var(--text-secondary)]">{provider}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">no providers detected yet</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {repo.breaking > 0 ? (
                    <StatusChip label={`${repo.breaking} breaking`} tone="danger" />
                  ) : (
                    <span className="text-[11.5px] tabular-nums text-[var(--text-tertiary)]">{repo.changes} changes</span>
                  )}
                  <span className="text-[11.5px] text-[var(--text-tertiary)]">{timeAgo(repo.lastSyncedAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        {localReposEnabled ? (
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Use a project on this computer"
              actions={<StatusChip label="local folder" tone="info" />}
            />
            <div className="p-4">
              <form
                id="local-connect-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = new FormData(event.currentTarget).get('path');
                  const path = typeof value === 'string' ? value.trim() : '';
                  if (!path) return;
                  void connectAndSync('/api/v1/repos/local', { path, name: '' });
                }}
              >
                <label htmlFor="local-path" className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                  Project folder path
                </label>
                <input
                  id="local-path"
                  name="path"
                  type="text"
                  required
                  autoComplete="off"
                  placeholder="/Users/you/projects/my-app"
                  className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-inset)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)]"
                />
                <p className="mt-2 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                  Paste the full path to a git repository. Inifore scans it in place and never edits your files until a
                  fix passes its checks.
                </p>
                <div className="mt-3">
                  <Button variant="primary" type="submit">
                    Connect folder
                  </Button>
                </div>
              </form>
            </div>
          </Panel>
        ) : !githubApp ? (
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="Use a project on this computer"
              actions={<StatusChip label="off" tone="neutral" />}
            />
            <div className="p-4 text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
              Local folders are turned off on this backend. For a personal setup, start Inifore with{' '}
              <span className="font-mono">npm run app</span> or set{' '}
              <span className="font-mono">INIFORE_ALLOW_LOCAL_REPOS=1</span>.
            </div>
          </Panel>
        ) : null}

        {!githubApp ? (
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="GitHub" actions={<StatusChip label="not configured" tone="warning" />} />
            <div className="p-4 text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
              GitHub is not connected on this backend. You can use a local folder, or configure the GitHub App on the
              backend to connect repositories and open draft pull requests.
            </div>
          </Panel>
        ) : available.signInRequired ? (
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="GitHub" actions={<StatusChip label="sign-in required" tone="warning" />} />
            <div className="p-4 text-[12.5px] leading-[1.6] text-[var(--text-tertiary)]">
              Sign in with GitHub to list the repositories this installation can access.
            </div>
          </Panel>
        ) : (
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead
              title="GitHub"
              actions={<StatusChip label="connected" tone="success" />}
            />
            <div className="p-4">
              <p className="text-[12px] text-[var(--text-tertiary)]">
                Installed on{' '}
                {available.installations.length
                  ? available.installations.map((installation, index) => (
                      <span key={installation.id}>
                        {index > 0 ? ', ' : ''}
                        <span className="font-mono">{installation.accountLogin}</span>
                      </span>
                    ))
                  : 'no account yet'}
              </p>
              {available.error ? (
                <div className="mt-3">
                  <Notice tone="danger" role="alert">
                    {available.error}
                  </Notice>
                </div>
              ) : null}
              {available.repos.length ? (
                <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                  {available.repos.map((repo) => {
                    const isConnected = connected.has(repo.fullName);
                    return (
                      <li key={repo.fullName} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] text-[var(--text-primary)]">{repo.fullName}</div>
                          <div className="text-[11px] text-[var(--text-tertiary)]">
                            {repo.defaultBranch} · {repo.private ? 'private' : 'public'}
                          </div>
                        </div>
                        {isConnected ? (
                          <StatusChip label="connected" tone="success" />
                        ) : (
                          <Button
                            size="sm"
                            onClick={() =>
                              void connectAndSync('/api/v1/repos', {
                                owner: repo.owner,
                                name: repo.name,
                                defaultBranch: repo.defaultBranch || 'main',
                              })
                            }
                          >
                            Connect
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-3 text-[12px] leading-[1.6] text-[var(--text-tertiary)]">
                  No repositories are available to this installation. Add repositories in the GitHub App settings, or
                  connect by owner and name below.
                </p>
              )}

              <form
                id="connect-form"
                className="mt-4 grid gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void connectAndSync('/api/v1/repos', {
                    owner: String(form.get('owner') ?? '').trim(),
                    name: String(form.get('name') ?? '').trim(),
                  });
                }}
              >
                <div>
                  <label htmlFor="c-owner" className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                    Owner
                  </label>
                  <input
                    id="c-owner"
                    name="owner"
                    type="text"
                    required
                    autoComplete="off"
                    className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-inset)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)]"
                  />
                </div>
                <div>
                  <label htmlFor="c-name" className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                    Repository name
                  </label>
                  <input
                    id="c-name"
                    name="name"
                    type="text"
                    required
                    autoComplete="off"
                    className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-inset)] px-2.5 font-mono text-[12.5px] text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button variant="primary" type="submit">
                    Connect by owner and name
                  </Button>
                </div>
              </form>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
