import { useEffect, type ReactNode } from 'react';
import { boot, useAppState } from './state/store.ts';
import { replaceHashPath, useHashPath, navigate } from './hooks/useHashRoute.ts';
import { useEvents } from './hooks/useEvents.ts';
import { AppShell } from './components/AppShell.tsx';
import { BackendErrorPage } from './pages/BackendErrorPage.tsx';
import { SignInPage } from './pages/SignInPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ReposPage } from './pages/ReposPage.tsx';
import { RepoDetailPage } from './pages/RepoDetailPage.tsx';
import { ChangesPage } from './pages/ChangesPage.tsx';
import { ChangeDetailPage } from './pages/ChangeDetailPage.tsx';
import { PullsPage } from './pages/PullsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { ToastHost } from './components/ToastHost.tsx';

/**
 * The application shell and router.
 *
 * Routing rules mirror the legacy single-file client: no redirect for `/`,
 * signed-in visitors on `/login` are sent to `/`, everyone else is sent to
 * `/login`, and an unreachable backend replaces the page with the retry
 * screen. Route changes come from the hash, because the backend redirects to
 * `/#/...` after OAuth.
 */
export function App(): ReactNode {
  const path = useHashPath();
  const { health, authenticated, authReady } = useAppState();

  useEffect(() => {
    void boot();
  }, []);

  useEvents();

  // Sign-in redirects run in an effect so render stays pure — and only after
  // the first boot has resolved the session, so a deep link like `#/repos`
  // survives the load instead of bouncing through `/login` to `/`.
  useEffect(() => {
    if (!authReady || health === null) return;
    if (authenticated && path === '/login') navigate('/');
    else if (!authenticated && path !== '/login' && path !== '/') replaceHashPath('/login');
  }, [authReady, health, authenticated, path]);

  const navPath = path.split('?')[0];

  // The root route is a public product page until a session exists. Signed-in
  // visitors keep the original Overview route, and protected deep links still
  // redirect to /login through the effect above.
  if (health && authReady && !authenticated && navPath === '/') {
    return <LandingPage />;
  }

  let page: ReactNode;
  if (!health || !authReady) {
    page = <BackendErrorPage />;
  } else if (!authenticated) {
    page = <SignInPage />;
  } else if (navPath === '/') {
    page = <OverviewPage path={path} />;
  } else if (navPath.startsWith('/repos/')) {
    page = <RepoDetailPage repoId={decodeURIComponent(navPath.slice('/repos/'.length))} />;
  } else if (navPath === '/repos') {
    page = <ReposPage />;
  } else if (navPath.startsWith('/changes/')) {
    page = <ChangeDetailPage id={decodeURIComponent(navPath.slice('/changes/'.length))} />;
  } else if (navPath.startsWith('/changes')) {
    page = <ChangesPage path={path} />;
  } else if (navPath.startsWith('/prs')) {
    page = <PullsPage />;
  } else if (navPath.startsWith('/settings')) {
    page = <SettingsPage />;
  } else {
    page = <NotFoundPage />;
  }

  return (
    <AppShell path={path}>
      <ToastHost />
      {page}
    </AppShell>
  );
}
