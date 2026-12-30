import { useState, type ReactNode } from 'react';
import { doLocalLogin, showFlash, useAppState } from '../state/store.ts';
import { Button, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';

/**
 * Welcome and sign-in.
 *
 * Two ways in: a local session for a personal setup, and GitHub OAuth for
 * connecting repositories and opening draft pull requests.
 */
export function SignInPage(): ReactNode {
  const { health, apiBaseUrl } = useAppState();
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const localAuthEnabled = Boolean(health?.localAuthEnabled);
  const githubApp = Boolean(health?.githubApp);
  const hasAny = localAuthEnabled || githubApp;

  if (error) {
    return (
      <Notice tone="danger" role="alert">
        {error.message}
      </Notice>
    );
  }

  return (
    <>
      <PageHead
        title="Welcome to Inifore"
        sub="Watch the API providers your code depends on. When a provider changes something, Inifore finds the affected code, explains why, prepares a fix, and proves it before showing you the result."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <Panel flush>
            <SectionHead title={hasAny ? 'Get started' : 'Sign in'} />
            <div className="space-y-4 p-4">
              {localAuthEnabled ? (
                <div>
                  <Button
                    variant={githubApp ? 'ghost' : 'primary'}
                    size="lg"
                    id="local-login-btn"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void (async () => {
                        try {
                          await doLocalLogin();
                          const hash = window.location.hash;
                          if (hash === '#/login' || hash === '' || hash === '#/') window.location.hash = '#/';
                          showFlash('Signed in. You can connect a codebase now.', 'ok');
                        } catch (err) {
                          setError(err instanceof Error ? err : new Error(String(err)));
                        } finally {
                          setBusy(false);
                        }
                      })();
                    }}
                  >
                    Continue on this computer
                  </Button>
                  <p className="mt-2 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                    Local mode. No account or API key needed. Best when Inifore runs on this computer.
                  </p>
                </div>
              ) : null}

              {githubApp ? (
                <div>
                  <Button
                    variant={localAuthEnabled ? 'ghost' : 'primary'}
                    size="lg"
                    id="gh-signin"
                    href={`${apiBaseUrl}/api/v1/auth/github?next=%2F`}
                  >
                    Sign in with GitHub
                  </Button>
                  <p className="mt-2 text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                    Use this to connect GitHub repositories and open draft pull requests.
                  </p>
                </div>
              ) : null}

              {!hasAny ? (
                <Notice tone="warning" role="status">
                  <span className="font-medium text-[var(--text-primary)]">Sign-in is not set up yet.</span> Run{' '}
                  <span className="font-mono">npm run app</span> on the computer that runs Inifore to enable local
                  sign-in, or configure the GitHub App on the backend.
                </Notice>
              ) : null}

              <p className="text-[11.5px] leading-[1.6] text-[var(--text-tertiary)]">
                Using an API key from another Inifore instance? Open connection settings and paste it there.
              </p>
            </div>
          </Panel>

          <Panel flush>
            <SectionHead title="How it works" />
            <ol className="grid gap-4 p-4 sm:grid-cols-3">
              {[
                ['Connect a codebase', 'Choose a folder on this computer or connect a GitHub repository. No configuration file needed.'],
                ['Inifore watches', 'It finds the API providers and call sites in your code automatically, then compares provider changes against them.'],
                ['Review the proof', 'When something matters, it explains the impact, prepares a fix, runs tests, and shows a patch or draft pull request.'],
              ].map(([title, body], index) => (
                <li key={title} className="border-l-2 border-[var(--border-strong)] pl-3">
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                    step {index + 1}
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-[var(--text-primary)]">{title}</div>
                  <div className="mt-0.5 text-[12px] leading-[1.55] text-[var(--text-tertiary)]">{body}</div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <Panel flush className="h-fit">
          <SectionHead title="Your control" />
          <ul className="space-y-2.5 p-4">
            {[
              'Nothing is changed in your code while scanning.',
              'Fixes only count as proven after tests and checks pass.',
              'Merging is always your decision in GitHub or your editor.',
            ].map((item) => (
              <li key={item} className="flex gap-2.5 text-[12.5px] leading-[1.6] text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className="mt-[6px] inline-block h-[6px] w-[6px] shrink-0 bg-[var(--accent)]"
                />
                {item}
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
