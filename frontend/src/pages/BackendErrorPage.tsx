import type { ReactNode } from 'react';
import { boot, useAppState } from '../state/store.ts';
import { Button, Notice, PageHead, Panel, SectionHead } from '../components/AppUi.tsx';

/**
 * Shown whenever the backend cannot be reached.
 *
 * The client explains what it needs and offers a retry, instead of failing
 * silently.
 */
export function BackendErrorPage(): ReactNode {
  const { backendError, apiBaseUrl } = useAppState();

  return (
    <>
      <PageHead
        title="Inifore needs its backend"
        sub="This page is a static client. The backend does the watching, fixing, and proving."
      />

      <Panel flush className="mb-4">
        <SectionHead title="Connection" />
        <div className="p-4">
          <Notice tone="danger" role="alert">
            {backendError || `Could not reach ${apiBaseUrl || window.location.origin}`}
          </Notice>
          <p className="mt-3 max-w-[68ch] text-[12.5px] leading-[1.65] text-[var(--text-secondary)]">
            Start everything with <span className="font-mono">npm run app</span> in the project folder, or start only
            the backend with <span className="font-mono">npm run dev:backend</span>. Then press retry.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void boot()}>
              Retry connection
            </Button>
            <Button href="#/settings">Change backend URL</Button>
          </div>
        </div>
      </Panel>
    </>
  );
}
