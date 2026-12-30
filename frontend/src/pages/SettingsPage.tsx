import type { MouseEvent, ReactNode } from 'react';
import { api } from '../api/client.ts';
import type { SettingsResponse } from '../api/types.ts';
import { useAsync } from '../hooks/useAsync.ts';
import { formatInterval } from '../hooks/format.ts';
import { bump, showFlash, useAppState } from '../state/store.ts';
import { Button, KeyValue, LoadingBlock, Notice, PageHead, Panel, SectionHead, StatFigure } from '../components/AppUi.tsx';
import { StatusChip } from '../components/StatusChip.tsx';
import { errorMessage } from '../components/ui.tsx';

/** Response of the key create/rotate endpoints: the raw key is shown once. */
interface KeyMutationResponse {
  key: { rawKey: string };
}

const INPUT =
  'h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-inset)] px-2.5 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)]';
const MONO_INPUT = `${INPUT} font-mono`;
const LABEL = 'mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]';

/** Smooth-scroll the in-page section links without touching the hash. */
function scrollToSection(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  event.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * Settings: agent configuration, automatic operation, GitHub integration, and
 * API keys for scripts and the CLI.
 *
 * Secrets are encrypted on the backend and never returned to this page.
 */
export function SettingsPage(): ReactNode {
  const { tick } = useAppState();
  const { data, error } = useAsync(() => api<SettingsResponse>('/api/v1/settings'), [tick]);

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
        <LoadingBlock rows={6} label="Loading settings" />
      </Panel>
    );
  }

  const s = data;
  const ai = s.ai;
  const mode = ai.mode;
  const creds = ai.credentials || [];
  const keys = s.apiKeys || [];
  const automation = s.automation || { autoSyncMs: 0, autopilot: false, localReposEnabled: false };
  const agent = s.agent;
  const ready = Boolean(s.agentConfigured);
  const once = sessionStorage.getItem('inifore-new-key-once');
  const usage = ai.usage || { runs: 0, totalTokens: 0, estimatedCostUsd: 0, failures: 0, limits: null };

  /** Run a write call, toast the outcome, and refresh the page on success. */
  const act = async (fn: () => Promise<unknown>, okText: string): Promise<void> => {
    try {
      await fn();
      showFlash(okText, 'ok');
      bump();
    } catch (err) {
      showFlash(errorMessage(err), 'danger');
    }
  };

  const sectionLink = (id: string, label: string): ReactNode => (
    <a
      href="#/settings"
      onClick={(event) => scrollToSection(event, id)}
      className="rounded-[var(--radius-pill)] border border-[var(--border-hairline)] px-2.5 py-[3px] text-[11.5px] text-[var(--text-tertiary)] no-underline transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]"
    >
      {label}
    </a>
  );

  return (
    <>
      <PageHead
        title="Settings"
        sub="Configure the agent, automatic watching, GitHub, and API access. Secrets are encrypted on the backend and never shown back to this page."
      />

      <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Settings sections">
        {sectionLink('ai-configuration', 'Agent')}
        {sectionLink('settings-automation', 'Automatic operation')}
        {sectionLink('settings-github', 'GitHub')}
        {sectionLink('settings-keys', 'API keys')}
      </nav>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <Panel flush id="ai-configuration">
            <SectionHead
              title="Agent"
              actions={ready ? <StatusChip label="ready" tone="success" /> : <StatusChip label="not configured" tone="warning" />}
            />
            <div className="p-4">
              <Notice tone={ready ? 'success' : 'warning'} role="status">
                <span className="font-medium text-[var(--text-primary)]">
                  {ready
                    ? 'The agent is ready. Investigation and fixes can run.'
                    : 'No agent is configured yet. Detection works, but investigation and fixes need one.'}
                </span>
              </Notice>

              <div className="mt-4">
                <KeyValue
                  items={[
                    [
                      'Server agent',
                      <span key="a" className="flex flex-col items-start gap-1">
                        {agent.serverConfigured ? (
                          <StatusChip label="configured" tone="success" />
                        ) : (
                          <StatusChip label="not configured" tone="warning" />
                        )}
                        <span className="text-[11.5px] leading-[1.55] text-[var(--text-tertiary)]">
                          Set by whoever started the backend, for example{' '}
                          <span className="font-mono">opencode run</span>.
                        </span>
                      </span>,
                    ],
                    [
                      'Managed AI',
                      ai.managedReady ? (
                        <StatusChip label="available" tone="success" />
                      ) : (
                        <StatusChip label="not available" tone="warning" />
                      ),
                    ],
                    [
                      'Your API keys',
                      creds.length ? (
                        <StatusChip label={`${creds.length} saved`} tone="success" />
                      ) : (
                        <StatusChip label="none yet" tone="neutral" />
                      ),
                    ],
                    [
                      'Ready to use',
                      ready ? (
                        <StatusChip label="yes" tone="success" />
                      ) : (
                        <StatusChip label="no" tone="warning" />
                      ),
                    ],
                  ]}
                />
              </div>

              <details className="group mt-4 border-t border-[var(--border-hairline)] pt-3" open={!ready}>
                <summary className="inline-flex min-h-9 cursor-pointer list-none items-center text-[12px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]">
                  <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
                    ›
                  </span>
                  Choose how the agent runs
                </summary>
                <div className="pt-3">
                  <form
                    id="mode-form"
                    className="grid gap-3 sm:grid-cols-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      void act(
                        () =>
                          api('/api/ai/settings', {
                            method: 'POST',
                            body: {
                              mode: String(form.get('mode') ?? ''),
                              managedModel: String(form.get('managedModel') ?? ''),
                            },
                          }),
                        'Agent mode saved.',
                      );
                    }}
                  >
                    <div>
                      <label htmlFor="ai-mode" className={LABEL}>
                        Mode
                      </label>
                      <select id="ai-mode" name="mode" defaultValue={mode === 'byok' ? 'byok' : 'managed'} className={INPUT}>
                        <option value="managed">Inifore-managed (server provides)</option>
                        <option value="byok">Bring your own key (BYOK)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="managed-model" className={LABEL}>
                        Managed model (optional)
                      </label>
                      <input
                        id="managed-model"
                        name="managedModel"
                        type="text"
                        defaultValue={ai.managedModel || ''}
                        placeholder="server default"
                        className={MONO_INPUT}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Button variant="primary" type="submit">
                        Save mode
                      </Button>
                    </div>
                  </form>

                  <form
                    id="byok-form"
                    className="mt-5 grid gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const field = (name: string): string => String(form.get(name) ?? '');
                      void act(
                        () =>
                          api('/api/ai/credentials', {
                            method: 'POST',
                            body: {
                              provider: field('provider'),
                              model: field('model'),
                              apiKey: field('apiKey'),
                              baseUrl: field('baseUrl'),
                            },
                          }),
                        'API key encrypted and saved.',
                      );
                      event.currentTarget.reset();
                    }}
                  >
                    <div>
                      <label htmlFor="byok-provider" className={LABEL}>
                        Provider
                      </label>
                      <select id="byok-provider" name="provider" defaultValue="openai" className={INPUT}>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openai_compatible">OpenAI-compatible</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="byok-model" className={LABEL}>
                        Model
                      </label>
                      <input
                        id="byok-model"
                        name="model"
                        type="text"
                        required
                        placeholder="gpt-4o-mini"
                        className={MONO_INPUT}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="byok-key" className={LABEL}>
                        API key
                      </label>
                      <input
                        id="byok-key"
                        name="apiKey"
                        type="password"
                        required
                        autoComplete="new-password"
                        placeholder="Enter a new key"
                        className={INPUT}
                      />
                      <p className="mt-1.5 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                        Encrypted on the backend. Saving replaces the stored key. It is never shown again.
                      </p>
                    </div>
                    <div>
                      <label htmlFor="byok-base" className={LABEL}>
                        Base URL (OpenAI-compatible only)
                      </label>
                      <input id="byok-base" name="baseUrl" type="url" placeholder="https://api.example.com/v1" className={MONO_INPUT} />
                    </div>
                    <div className="flex items-end">
                      <Button variant="primary" type="submit">
                        Save encrypted key
                      </Button>
                    </div>
                  </form>

                  {creds.length === 0 ? (
                    <p className="mt-4 text-[12.5px] text-[var(--text-tertiary)]">No personal API key saved.</p>
                  ) : (
                    <ul className="mt-4 divide-y divide-[var(--border-hairline)]">
                      {creds.map((cred) => (
                        <li
                          key={cred.id}
                          className="grid gap-1.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[12.5px] font-medium text-[var(--text-primary)]">{cred.provider}</span>
                              <span className="font-mono text-[11px] text-[var(--text-tertiary)]">{cred.model}</span>
                              <span className="text-[11px] text-[var(--text-tertiary)]">
                                {cred.repoId ? 'repository' : 'workspace'}
                              </span>
                            </div>
                            <div className="mt-1">
                              {cred.lastTestStatus === 'ok' ? (
                                <StatusChip label="verified" tone="success" />
                              ) : cred.lastTestStatus === 'failed' ? (
                                <StatusChip label="test failed" tone="danger" />
                              ) : (
                                <StatusChip label="not tested" tone="neutral" />
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 gap-1.5">
                            <Button
                              size="sm"
                              onClick={() =>
                                void act(
                                  () =>
                                    api(`/api/ai/credentials/${encodeURIComponent(cred.id)}/test`, {
                                      method: 'POST',
                                      body: {},
                                    }),
                                  'Connection test finished.',
                                )
                              }
                            >
                              Test
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => {
                                if (!window.confirm('Delete this API key? It cannot be recovered.')) return;
                                void act(
                                  () =>
                                    api(`/api/ai/credentials/${encodeURIComponent(cred.id)}/delete`, {
                                      method: 'POST',
                                      body: {},
                                    }),
                                  'API key deleted.',
                                );
                              }}
                            >
                              Delete
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            </div>
          </Panel>

          <Panel flush id="settings-automation">
            <SectionHead
              title="Automatic operation"
              actions={
                automation.autoSyncMs > 0 || automation.autopilot ? (
                  <StatusChip label="automatic" tone="success" />
                ) : (
                  <StatusChip label="manual" tone="warning" />
                )
              }
            />
            <div className="p-4">
              <KeyValue
                items={[
                  ['Auto-sync', <span key="a" className="font-medium">{formatInterval(automation.autoSyncMs)}</span>],
                  [
                    'Autopilot',
                    automation.autopilot ? (
                      <span key="b">
                        <span className="font-medium text-[var(--success)]">On</span>
                        <span className="text-[var(--text-tertiary)]">
                          {' '}
                          New changes are investigated, fixed, and for GitHub projects opened as draft PRs automatically.
                        </span>
                      </span>
                    ) : (
                      <span key="b">
                        <span className="font-medium">Off</span>
                        <span className="text-[var(--text-tertiary)]">
                          {' '}
                          Use the action on each change to investigate and fix.
                        </span>
                      </span>
                    ),
                  ],
                  [
                    'Local folders',
                    <span key="c">
                      {automation.localReposEnabled ? 'Allowed on this backend' : 'Off, only GitHub repositories'}
                    </span>,
                  ],
                ]}
              />
              <p className="mt-4 max-w-[68ch] text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                These are server settings. For a personal setup, <span className="font-mono">npm run app</span> starts with
                local folders, auto-sync every 15 minutes, and autopilot on. On a hosted server, set{' '}
                <span className="font-mono">INIFORE_AUTO_SYNC_MS</span> and <span className="font-mono">INIFORE_AUTOPILOT</span>.
              </p>
            </div>
          </Panel>

          <Panel flush id="settings-github">
            <SectionHead
              title="GitHub integration"
              actions={s.githubReady ? <StatusChip label="configured" tone="success" /> : <StatusChip label="incomplete" tone="warning" />}
            />
            <div className="p-4">
              <KeyValue
                items={[
                  [
                    'Permissions',
                    <span key="p">
                      Contents read/write. Pull requests read/write. Metadata read. No merge, admin, or workflow rights.
                    </span>,
                  ],
                  ['Repositories', <a key="r" href="#/repos" className="text-[var(--accent-text)] no-underline hover:underline">Manage connected repositories</a>],
                ]}
              />
            </div>
          </Panel>

          <Panel flush id="settings-keys">
            <SectionHead title="API keys" meta="not agent credentials" />
            <div className="p-4">
              {once ? (
                <div className="mb-3">
                  <Notice tone="success" role="status">
                    <span className="font-medium text-[var(--text-primary)]">Copy this key now. It is not shown again.</span>
                    <div className="mt-1.5 break-all font-mono text-[12px]">{once}</div>
                  </Notice>
                </div>
              ) : null}

              <details className="group" open={Boolean(once)}>
                <summary className="inline-flex min-h-9 cursor-pointer list-none items-center text-[12px] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]">
                  <span aria-hidden="true" className="mr-1.5 transition-transform group-open:rotate-90">
                    ›
                  </span>
                  Keys for scripts, CLI, and integrations
                </summary>
                <div className="pt-3">
                  <p className="max-w-[68ch] text-[12px] leading-[1.6] text-[var(--text-tertiary)]">
                    The raw key is shown only once. Only its hash is stored. GitHub sign-in or local mode is enough for
                    this web client. Write operations need a read and write key.
                  </p>
                  <form
                    id="key-form"
                    className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px_auto] sm:items-end"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const name = String(form.get('name') ?? '');
                      const scope = String(form.get('scope') ?? 'read');
                      void (async () => {
                        try {
                          const res = await api<KeyMutationResponse>('/api/ai/keys', {
                            method: 'POST',
                            body: { name, scope },
                          });
                          sessionStorage.setItem('inifore-new-key-once', res.key.rawKey);
                          bump();
                        } catch (err) {
                          showFlash(errorMessage(err), 'danger');
                        }
                      })();
                      event.currentTarget.reset();
                    }}
                  >
                    <div>
                      <label htmlFor="key-name" className={LABEL}>
                        Key name
                      </label>
                      <input id="key-name" name="name" type="text" required placeholder="CI integration" className={INPUT} />
                    </div>
                    <div>
                      <label htmlFor="key-scope" className={LABEL}>
                        Scope
                      </label>
                      <select id="key-scope" name="scope" defaultValue="read" className={INPUT}>
                        <option value="read">read</option>
                        <option value="write">read + write</option>
                      </select>
                    </div>
                    <div>
                      <Button type="submit">Create key</Button>
                    </div>
                  </form>

                  {keys.length === 0 ? (
                    <p className="mt-3 text-[12.5px] text-[var(--text-tertiary)]">No API keys yet.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                      {keys.map((key) => (
                        <li
                          key={key.id}
                          className="grid gap-1.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[12.5px] font-medium text-[var(--text-primary)]">{key.name}</span>
                              <span className="font-mono text-[11px] text-[var(--text-tertiary)]">{key.prefix}…</span>
                            </div>
                            <div className="mt-1 flex items-center gap-2">
                              {(key.scopes || []).join(', ')}
                              {key.revokedAt ? (
                                <StatusChip label="revoked" tone="danger" />
                              ) : (
                                <StatusChip label="active" tone="success" />
                              )}
                            </div>
                          </div>
                          {key.revokedAt ? null : (
                            <div className="flex shrink-0 gap-1.5">
                              <Button
                                size="sm"
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      'Rotate this key? The existing key stops working immediately.',
                                    )
                                  ) {
                                    return;
                                  }
                                  void (async () => {
                                    try {
                                      const res = await api<KeyMutationResponse>(
                                        `/api/ai/keys/${encodeURIComponent(key.id)}/rotate`,
                                        { method: 'POST', body: {} },
                                      );
                                      sessionStorage.setItem('inifore-new-key-once', res.key.rawKey);
                                      bump();
                                    } catch (err) {
                                      showFlash(errorMessage(err), 'danger');
                                    }
                                  })();
                                }}
                              >
                                Rotate
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() =>
                                  void act(
                                    () =>
                                      api(`/api/ai/keys/${encodeURIComponent(key.id)}/revoke`, {
                                        method: 'POST',
                                        body: {},
                                      }),
                                    'API key revoked.',
                                  )
                                }
                              >
                                Revoke
                              </Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            </div>
          </Panel>
        </div>

        <div className="grid content-start gap-4">
          <Panel flush className="shadow-[var(--shadow-1)]">
            <SectionHead title="Managed AI usage today" />
            <div className="grid grid-cols-2 gap-x-4 gap-y-4 p-4">
              <StatFigure value={usage.runs || 0} label="Executions" />
              <StatFigure value={usage.totalTokens || 0} label="Total tokens" />
              <StatFigure value={`$${Number(usage.estimatedCostUsd || 0).toFixed(4)}`} label="Estimated cost" />
              <StatFigure
                value={usage.failures || 0}
                label="Failures"
                tone={usage.failures ? 'danger' : 'neutral'}
              />
            </div>
            <div className="border-t border-[var(--border-hairline)] px-4 py-2.5 text-[11.5px] text-[var(--text-tertiary)]">
              Daily run limit: {usage.limits?.dailyRunLimit ?? 'not configured'}
            </div>
          </Panel>

          <Panel flush id="security">
            <SectionHead title="Security" />
            <ul className="space-y-2.5 p-4">
              {[
                'Credentials are encrypted on the backend and resolved server-side at execution time.',
                'Keys are never returned after saving, sent to GitHub, or written to logs.',
                'Every change requires a write-scope key or a signed-in session.',
                'Fixes only become a draft pull request after independent checks pass. Nothing is merged automatically.',
              ].map((item) => (
                <li key={item} className="flex gap-2.5 text-[12px] leading-[1.6] text-[var(--text-secondary)]">
                  <span aria-hidden="true" className="mt-[6px] inline-block h-[6px] w-[6px] shrink-0 bg-[var(--accent)]" />
                  {item}
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
