import { useEffect, useState, type ReactNode } from 'react';
import { doSignOut, useAppState } from '../state/store.ts';
import { PixelMark } from './PixelMark.tsx';

/**
 * Application shell.
 *
 * A fixed navigation rail, a slim top bar carrying workspace context and
 * search, and a scrolling content column. The theme is a CSS variable swap on
 * the scope class, so switching never re-renders the tree.
 */

type Theme = 'dark' | 'light';

const THEME_KEY = 'inifore-app-theme';

interface NavEntry {
  href: string;
  label: string;
  hint: string;
  glyph: ReactNode;
}

function glyph(path: string): ReactNode {
  const stroke = 'currentColor';
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke,
    strokeWidth: 1.5,
    strokeLinecap: 'square' as const,
    strokeLinejoin: 'miter' as const,
    'aria-hidden': true,
    focusable: 'false' as const,
  };
  if (path === '/') {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="5" height="5" />
        <rect x="9" y="2" width="5" height="5" />
        <rect x="2" y="9" width="5" height="5" />
        <rect x="9" y="9" width="5" height="5" />
      </svg>
    );
  }
  if (path === '/changes') {
    return (
      <svg {...common}>
        <path d="M8 1.5 L14 5 L14 11 L8 14.5 L2 11 L2 5 Z" />
        <path d="M8 5.5 L8 10.5" />
      </svg>
    );
  }
  if (path === '/repos') {
    return (
      <svg {...common}>
        <path d="M2 4 L6 4 L7.5 6 L14 6 L14 12.5 L2 12.5 Z" />
      </svg>
    );
  }
  if (path === '/prs') {
    return (
      <svg {...common}>
        <circle cx="4" cy="3.5" r="1.5" />
        <circle cx="4" cy="12.5" r="1.5" />
        <circle cx="12" cy="8" r="1.5" />
        <path d="M4 5 L4 11 M5.5 3.5 L10.5 7 M5.5 12.5 L10.5 9" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.5 L8 4 M8 12 L8 14.5 M1.5 8 L4 8 M12 8 L14.5 8" />
    </svg>
  );
}

const NAV: ReadonlyArray<NavEntry> = [
  { href: '/', label: 'Overview', hint: 'Operational centre', glyph: glyph('/') },
  { href: '/changes', label: 'API changes', hint: 'Detected drift', glyph: glyph('/changes') },
  { href: '/repos', label: 'Repositories', hint: 'Watched sources', glyph: glyph('/repos') },
  { href: '/prs', label: 'Pull requests', hint: 'Draft repairs', glyph: glyph('/prs') },
  { href: '/settings', label: 'Settings', hint: 'Agent and credentials', glyph: glyph('/settings') },
];

function getSavedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

function getInitialTheme(): Theme {
  const saved = getSavedTheme();
  if (saved) return saved;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** The app shell: rail, top bar, content slot, toast host. */
export function AppShell({ path, children }: { path: string; children: ReactNode }): ReactNode {
  const { health, authenticated, user } = useAppState();
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const navPath = path.split('?')[0];

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.colorScheme;
    root.style.colorScheme = theme;
    return () => {
      root.style.colorScheme = previous;
    };
  }, [theme]);

  const toggleTheme = (): void => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // The choice still applies for this session when storage is unavailable.
    }
    setTheme(next);
  };

  let connection: { label: string; tone: 'success' | 'warning' | 'danger' } = {
    label: 'Checking backend',
    tone: 'warning',
  };
  if (health === null) {
    connection = { label: 'Backend unreachable', tone: 'danger' };
  } else if (!authenticated) {
    connection = { label: 'Not signed in', tone: 'warning' };
  } else {
    connection = { label: 'Connected', tone: 'success' };
  }

  const dotColor =
    connection.tone === 'success'
      ? 'var(--success)'
      : connection.tone === 'warning'
        ? 'var(--warning)'
        : 'var(--danger)';

  return (
    <div className="app-shell" data-theme={theme}>
      <a
        href="#app-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-[var(--radius-sm)] focus:bg-[var(--accent)] focus:px-4 focus:py-2 focus:text-[var(--text-inverted)]"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('app-main')?.focus();
        }}
      >
        Skip to content
      </a>

      <aside className="flex h-screen flex-col border-r border-[var(--border-hairline)] bg-[var(--surface-raised)] max-[980px]:sticky max-[980px]:top-0 max-[980px]:z-30 max-[980px]:h-auto max-[980px]:flex-row max-[980px]:items-center max-[980px]:gap-6 max-[980px]:border-b max-[980px]:border-r-0 max-[980px]:px-4 max-[980px]:py-2.5">
        <a
          href="#/"
          className="flex items-center gap-2.5 px-4 py-4 text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)] no-underline max-[980px]:px-0 max-[980px]:py-0"
          aria-label="Inifore overview"
        >
          <span className="flex items-end gap-[3px]" aria-hidden="true">
            <span className="h-[15px] w-[5px] bg-[var(--accent)]"></span>
            <span className="h-[9px] w-[5px] bg-[var(--accent)] opacity-55"></span>
          </span>
          Inifore
        </a>

        <nav className="flex flex-1 flex-col gap-0.5 px-2 max-[980px]:flex-row max-[980px]:gap-1 max-[980px]:overflow-x-auto max-[980px]:px-0" aria-label="Primary">
          {NAV.map((entry) => {
            const active =
              entry.href === '/' ? navPath === '/' : navPath.startsWith(entry.href);
            return (
              <a
                key={entry.href}
                href={`#${entry.href}`}
                aria-current={active ? 'page' : undefined}
                title={entry.hint}
                className={`group flex items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-[7px] text-[13px] no-underline transition-colors duration-100 max-[980px]:whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent-subtle)] font-semibold text-[var(--text-primary)] shadow-[inset_2px_0_0_var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-overlay)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={active ? 'text-[var(--accent-text)]' : 'text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]'}
                >
                  {entry.glyph}
                </span>
                {entry.label}
                {active ? (
                  <span aria-hidden="true" className="ml-auto h-[13px] w-[2px] bg-[var(--accent)] max-[980px]:hidden" />
                ) : null}
              </a>
            );
          })}
        </nav>

        <div className="mt-auto flex flex-col gap-2 border-t border-[var(--border-hairline)] px-4 py-3 max-[980px]:ml-auto max-[980px]:mt-0 max-[980px]:flex-row max-[980px]:items-center max-[980px]:gap-4 max-[980px]:border-t-0 max-[980px]:px-0 max-[980px]:py-0">
          <span className="flex items-center gap-2 text-[11.5px] text-[var(--text-tertiary)]">
            <span
              aria-hidden="true"
              className="inline-block h-[7px] w-[7px] rounded-full"
              style={{ background: dotColor }}
            />
            {connection.label}
          </span>
          {authenticated && user?.login ? (
            <span className="flex items-center gap-2 text-[11.5px] text-[var(--text-tertiary)]">
              <PixelMark name={user.login} size={16} color="var(--text-tertiary)" />
              <span className="font-mono">{user.login}</span>
            </span>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex h-[52px] items-center gap-4 border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/92 px-6 backdrop-blur-sm max-[980px]:static max-[980px]:h-auto max-[980px]:border-b-0 max-[980px]:px-0 max-[980px]:py-0 max-[980px]:backdrop-blur-none">
          <Breadcrumbs path={navPath} />
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-transparent px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-overlay)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-pressed={theme === 'light'}
              onClick={toggleTheme}
            >
              <ThemeGlyph theme={theme} />
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>

            {authenticated ? (
              <button
                type="button"
                className="inline-flex h-8 items-center rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-transparent px-2.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-overlay)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                onClick={() => void doSignOut()}
              >
                Sign out
              </button>
            ) : null}
          </div>
        </header>

        <main
          id="app-main"
          tabIndex={-1}
          className="min-w-0 flex-1 px-6 py-6 outline-none max-[1280px]:px-5 max-[768px]:px-4 max-[768px]:py-4"
        >
          {children}
        </main>
      </div>
    </div>
  );
}

/** A sun or moon glyph for the theme toggle. */
function ThemeGlyph({ theme }: { theme: Theme }): ReactNode {
  const common = {
    width: 14,
    height: 14,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    'aria-hidden': true,
    focusable: 'false' as const,
  };
  if (theme === 'dark') {
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="3" />
        <path d="M8 1.5 L8 3.5 M8 12.5 L8 14.5 M1.5 8 L3.5 8 M12.5 8 L14.5 8 M3.4 3.4 L4.8 4.8 M11.2 11.2 L12.6 12.6 M12.6 3.4 L11.2 4.8 M4.8 11.2 L3.4 12.6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M13 9.5 A5.5 5.5 0 0 1 6.5 3 A5.5 5.5 0 1 0 13 9.5 Z" />
    </svg>
  );
}

/** A minimal path breadcrumb. Routes are hash based, so these are labels. */
function Breadcrumbs({ path }: { path: string }): ReactNode {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0) {
    return (
      <span className="text-[12px] text-[var(--text-tertiary)]">
        Workspace <span className="mx-1.5 text-[var(--border-strong)]">/</span> Overview
      </span>
    );
  }
  const labels: Record<string, string> = {
    changes: 'API changes',
    repos: 'Repositories',
    prs: 'Pull requests',
    settings: 'Settings',
  };
  const crumb = labels[parts[0] ?? ''] ?? 'Detail';
  return (
    <span className="text-[12px] text-[var(--text-tertiary)]">
      Workspace <span className="mx-1.5 text-[var(--border-strong)]">/</span> {crumb}
    </span>
  );
}
