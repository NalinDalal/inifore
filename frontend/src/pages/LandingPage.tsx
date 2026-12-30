import { useEffect, useState, type ReactNode } from 'react';
import { doLocalLogin, showFlash, useAppState } from '../state/store.ts';
import {
  ArtifactMeta,
  DiffPanel,
  DriftNotice,
  GateList,
  PipelineStrip,
  ProductPanel,
  ProductRow,
  StatusTag,
  type StatusTone,
} from './product/ProductArtifacts.tsx';

/**
 * Public Color Field landing page for signed-out visitors at the root route.
 *
 * Two coordinated visual layers:
 *   - Marketing: Color Field palette (coral, orange, cobalt, acid), Bricolage
 *     Grotesque display type, overlapping color planes, editorial composition.
 *   - Product: the official product palette (midnight navy, signal blue,
 *     drift teal, alert amber, ice cyan, Inter), used for every technical
 *     artifact so evidence reads as engineering output, not decoration.
 */

type Theme = 'light' | 'dark';
type ProofTabId = 'change' | 'impact' | 'fix' | 'proof';

const THEME_KEY = 'inifore-public-theme';

const PRIMARY_BUTTON =
  'inline-flex min-h-12 items-center justify-center border-2 border-poster-ink bg-poster-ink px-6 py-3 text-base font-extrabold text-acid shadow-[4px_4px_0_rgba(17,21,15,.22)] transition-transform duration-150 ease-spring hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acid active:translate-x-0.5 active:translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60';
const SECONDARY_BUTTON =
  'inline-flex min-h-12 items-center justify-center border-2 border-cream bg-transparent px-6 py-3 text-base font-bold text-cream transition-[background-color,color,transform] duration-150 ease-spring hover:bg-cream hover:text-cobalt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream active:scale-[0.97]';
const LIGHT_MUTED = 'text-black/65 dark:text-cream/65';
const LIGHT_SOFT = 'text-black/75 dark:text-cream/75';
const LIGHT_BORDER = 'border-poster-ink/20 dark:border-cream/20';
const MONO_LABEL = 'font-mono text-sm tracking-[0.08em]';

const PROOF_TABS: ReadonlyArray<{ id: ProofTabId; label: string }> = [
  { id: 'change', label: 'Change' },
  { id: 'impact', label: 'Impact' },
  { id: 'fix', label: 'Fix' },
  { id: 'proof', label: 'Proof' },
];

const PROCESS_STEPS = [
  {
    number: '01',
    title: 'Watch the contract',
    body: 'Connect a repository and its provider sources. Inifore discovers API, SDK, and webhook usage, then stores a baseline and the fields your code reads.',
    evidence: 'baseline.json + call-site contracts',
  },
  {
    number: '02',
    title: 'Match the impact',
    body: 'When a provider contract changes, deterministic matching binds changed fields to the exact lines that read them. Every impact includes its evidence.',
    evidence: 'provider field -> src/file.ts:line',
  },
  {
    number: '03',
    title: 'Prepare the repair',
    body: 'An external agent investigates the evidence, edits the source, and adds a regression test. The acceptance criteria exist before implementation starts.',
    evidence: 'decision.json + remediation.patch',
  },
  {
    number: '04',
    title: 'Prove before delivery',
    body: 'Independent gates run before and after the fix. Only a proven fix can become a draft pull request. A failed gate stops the delivery.',
    evidence: 'proven=true or stop',
  },
] as const;

const GATES = [
  {
    name: 'Red gate',
    result: 'The bug is real',
    body: 'The new regression test fails against the original code. This proves the test can catch the reported problem.',
  },
  {
    name: 'Green gate',
    result: 'The fix works',
    body: 'The same suite passes with the source fix applied. A patch that breaks the suite cannot pass.',
  },
  {
    name: 'Conformance',
    result: 'The contract holds',
    body: 'Every read under an impacted path still exists in the new provider contract.',
  },
  {
    name: 'Test integrity',
    result: 'The proof stays honest',
    body: 'The fix cannot pass by deleting or weakening the test that detected the problem.',
  },
] as const;

const TRUST_ROWS = [
  {
    title: 'Draft means draft',
    body: 'Pull requests stay unmerged. Review and merge in GitHub when you are ready. Inifore never deploys your code.',
  },
  {
    title: 'Small GitHub footprint',
    body: 'The App requests repository contents and pull requests, plus metadata. No administration, workflow, or merge permission.',
  },
  {
    title: 'Credentials stay server-side',
    body: 'The backend encrypts stored credentials and resolves them only when a job runs. The browser never receives the saved secrets.',
  },
  {
    title: 'Work survives a closed tab',
    body: 'The backend owns the database, jobs, and scheduler. Closing the browser does not stop a running investigation or proof.',
  },
] as const;

/** The drift problem, stated concretely. */
const DRIFT_MODES = [
  {
    mode: 'Type change',
    detail: 'A field that was a number becomes an object. The read still compiles; the runtime assumption does not hold.',
  },
  {
    mode: 'Field removal',
    detail: 'A response property disappears. Code that reads it now reads undefined far from the call site.',
  },
  {
    mode: 'Enum expansion',
    detail: 'A documented value set grows. The old classifier treats a newly valid state as invalid and blocks healthy accounts.',
  },
  {
    mode: 'Semantic shift',
    detail: 'The field keeps its name and type, but the provider changes what it means. Nothing in your type system catches it.',
  },
] as const;

/** Verified provider integrations, sourced from the product's provider registry. */
const PROVIDER_SOURCES = [
  {
    provider: 'Stripe',
    kind: 'OpenAPI spec',
    detail: 'Structured spec diff',
    verified: true,
  },
  {
    provider: 'GitHub',
    kind: 'OpenAPI spec',
    detail: 'Structured spec diff',
    verified: true,
  },
  {
    provider: 'Twilio',
    kind: 'Changelog',
    detail: 'Prose-level detection',
    verified: true,
  },
  {
    provider: 'OpenAI',
    kind: 'Changelog',
    detail: 'Prose-level detection',
    verified: true,
  },
  {
    provider: 'Anthropic',
    kind: 'Release notes',
    detail: 'Prose-level detection',
    verified: true,
  },
  {
    provider: 'AWS',
    kind: 'Release notes',
    detail: 'Prose-level detection',
    verified: true,
  },
  {
    provider: 'Slack',
    kind: 'Changelog',
    detail: 'Prose-level detection',
    verified: true,
  },
  {
    provider: 'Zendesk',
    kind: 'Changelog',
    detail: 'Prose-level detection',
    verified: true,
  },
] as const;

/** Real developer situations the workflow targets. */
const USE_CASES = [
  {
    label: 'Webhook handlers',
    body: 'Your webhook route reads a response field whose meaning the provider widened. The handler keeps returning the old state.',
    scope: 'sdk + webhook',
  },
  {
    label: 'SDK upgrade',
    body: 'A dependency upgrade changes a return type. The compiler flags the call site; it does not tell you which runtime behaviour broke.',
    scope: 'dependency',
  },
  {
    label: 'SDK response models',
    body: 'The provider adds a field to a documented object. Your code still works, but it is now reading a stale shape.',
    scope: 'api spec',
  },
  {
    label: 'Fetch call sites',
    body: 'A hand-written request uses a path parameter the provider renamed. The endpoint resolves, but to a different route.',
    scope: 'http',
  },
] as const;

/** How this differs from the obvious alternatives. */
const DIFFERENTIATION = [
  {
    vs: 'Changelog watching',
    ours: 'Binds a changed provider field to the exact source line that reads it.',
  },
  {
    vs: 'Dependency update bots',
    ours: 'Reads what your code assumes, not just what the package version changed.',
  },
  {
    vs: 'AI code review',
    ours: 'A failed gate stops delivery. The engine decides, not the agent that wrote the patch.',
  },
  {
    vs: 'CI-only checks',
    ours: 'Runs in the background against watched provider sources and opens a draft when a fix is proven.',
  },
] as const;

/** Honest questions a developer will actually ask. */
const FAQS = [
  {
    q: 'Does Inifore merge my pull request?',
    a: 'No. It can open a draft pull request for review. Merging stays in your hands and in GitHub.',
  },
  {
    q: 'What does it need access to?',
    a: 'Repository contents and pull requests, plus metadata. The GitHub App does not request administration, workflow, or merge permission.',
  },
  {
    q: 'What if a provider only publishes prose changelogs?',
    a: 'Detection still runs, but impact evidence is weaker. Structured provider specs produce the strongest field-level binding, which is why Inifore tells you when a source is prose-only.',
  },
  {
    q: 'Does it call an LLM?',
    a: 'Inifore itself does not. Detection, matching, and the proof gates are deterministic. It invokes an external agent command that you configure, and that agent writes the patch.',
  },
  {
    q: 'Can it miss drift?',
    a: 'Yes. Static discovery cannot follow every dynamic or indirect data path. Proof covers your test suite and contract conformance, not live production behavior.',
  },
  {
    q: 'Where do the credentials live?',
    a: 'In the backend. Stored credentials are encrypted and resolved only when a job runs. The browser never receives them.',
  },
] as const;

function getSavedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function getInitialTheme(): Theme {
  const saved = getSavedTheme();
  if (saved) return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** A two-state theme preference, system-led until the visitor chooses. */
function usePublicTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.colorScheme;
    root.style.colorScheme = theme;
    return () => {
      root.style.colorScheme = previous;
    };
  }, [theme]);

  const toggle = (): void => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // The choice still works for this page when storage is unavailable.
    }
    setTheme(next);
  };

  return { theme, toggle };
}

/** Hash routes belong to the app router, so section links scroll directly. */
function SectionLink({ target, className, children }: { target: string; className?: string; children: ReactNode }): ReactNode {
  return (
    <a
      href={`#${target}`}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        const section = document.getElementById(target);
        if (!section) return;
        section.scrollIntoView({ block: 'start' });
        section.focus({ preventScroll: true });
      }}
    >
      {children}
    </a>
  );
}

/** The single primary action, adapted to the sign-in methods this backend offers. */
function StartAction({ className = '' }: { className?: string }): ReactNode {
  const { health, apiBaseUrl } = useAppState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const localAuth = Boolean(health?.localAuthEnabled);
  const githubApp = Boolean(health?.githubApp);
  const classes = `${PRIMARY_BUTTON} ${className}`;

  if (githubApp && !localAuth) {
    return (
      <a className={classes} href={`${apiBaseUrl}/api/v1/auth/github?next=%2F`}>
        Sign in with GitHub
      </a>
    );
  }

  if (!localAuth) {
    return (
      <a className={classes} href="#/login">
        Start with a repo
      </a>
    );
  }

  return (
    <div className={className}>
      <button
        className={`${PRIMARY_BUTTON} w-full sm:w-auto`}
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          void (async () => {
            try {
              await doLocalLogin();
              showFlash('Signed in. You can connect a codebase now.', 'ok');
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : String(reason));
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        {busy ? 'Starting...' : 'Start with a repo'}
      </button>
      {error ? (
        <p className="mt-3 max-w-md border-2 border-poster-ink bg-ticket px-3 py-2 text-sm font-semibold text-poster-ink" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SectionHeading({
  title,
  body,
  id,
  inverted = false,
  kicker,
}: {
  title: string;
  body?: string;
  id: string;
  inverted?: boolean;
  kicker?: string;
}): ReactNode {
  return (
    <div>
      {kicker ? (
        <p className={`${MONO_LABEL} mb-5 font-medium ${inverted ? 'text-acid' : 'text-cobalt dark:text-acid'}`}>{kicker}</p>
      ) : null}
      <h2 id={id} className="max-w-[22ch] text-balance text-[clamp(2.6rem,4.6vw,4.75rem)] font-extrabold leading-[0.94] tracking-[-0.04em]">
        {title}
      </h2>
      {body ? (
        <p className={`mt-6 max-w-[64ch] text-pretty text-lg leading-8 ${inverted ? 'text-cream/80' : LIGHT_SOFT}`}>
          {body}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The change record. This is the central product artifact, so it uses the
 * official product palette rather than the marketing colors.
 */
function ProofExplorer(): ReactNode {
  const [active, setActive] = useState<ProofTabId>('impact');
  return (
    <ProductPanel
      label="change record 001"
      meta={
        <>
          <ArtifactMeta>2026-12-28</ArtifactMeta>
          <StatusTag tone="pass">proven</StatusTag>
        </>
      }
      className="w-full animate-console-in"
    >
      <div className="grid grid-cols-4 border-b border-cloud/12" role="tablist" aria-label="Evidence stages">
        {PROOF_TABS.map((tab, index) => {
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`proof-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`proof-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className={`min-w-0 border-r border-cloud/12 px-2 py-3 text-center text-[13px] font-semibold transition-colors last:border-r-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-signal-blue ${
                selected ? 'bg-signal-blue/15 text-ice-cyan' : 'text-steel hover:bg-cloud/8 hover:text-cloud'
              }`}
              onClick={() => setActive(tab.id)}
              onKeyDown={(event) => {
                let nextIndex: number | null = null;
                if (event.key === 'ArrowRight') nextIndex = (index + 1) % PROOF_TABS.length;
                else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + PROOF_TABS.length) % PROOF_TABS.length;
                else if (event.key === 'Home') nextIndex = 0;
                else if (event.key === 'End') nextIndex = PROOF_TABS.length - 1;
                if (nextIndex === null) return;
                event.preventDefault();
                const next = PROOF_TABS[nextIndex];
                if (!next) return;
                setActive(next.id);
                document.getElementById(`proof-tab-${next.id}`)?.focus();
              }}
            >
              <span className="mr-1 max-sm:hidden font-mono text-[11px] text-cloud/40">0{index + 1}</span>
              {tab.label}
            </button>
          );
        })}
      </div>
      {PROOF_TABS.map((tab) => (
        <div
          key={tab.id}
          id={`proof-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`proof-tab-${tab.id}`}
          hidden={active !== tab.id}
          className="min-h-[430px] px-4 py-5 sm:px-5"
        >
          <ActiveEvidence id={tab.id} />
        </div>
      ))}
      <p className="border-t border-cloud/12 px-4 py-3 text-[12px] leading-5 text-steel">
        Recorded on the included Stripe webhook fixture. The spec encodes a documented Stripe change; this is not live production traffic.
      </p>
    </ProductPanel>
  );
}

function ChangeEvidence(): ReactNode {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusTag tone="warn">breaking</StatusTag>
        <ArtifactMeta>stripe / account.updated</ArtifactMeta>
      </div>
      <h3 className="text-xl font-semibold tracking-[-0.02em] text-cloud">A webhook field changed meaning</h3>
      <p className="max-w-[56ch] text-[14px] leading-6 text-steel">
        <span className="font-mono text-ice-cyan">requirements.errors</span> now also includes errors whose requirement is listed in
        <span className="font-mono text-ice-cyan"> eventually_due</span>, not only currently due or past due requirements.
      </p>
      <dl className="border-t border-cloud/12">
        <ProductRow label="Source" value="POST /webhooks/account.updated" />
        <ProductRow label="Field" value="200.data.object.requirements.errors" tone="accent" />
        <ProductRow label="Result" value="One breaking change detected during sync." />
      </dl>
    </div>
  );
}

function ImpactEvidence(): ReactNode {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusTag tone="warn">affected / high</StatusTag>
        <ArtifactMeta>deterministic match</ArtifactMeta>
      </div>
      <h3 className="text-xl font-semibold tracking-[-0.02em] text-cloud">The diff resolves to one call site</h3>
      <p className="max-w-[56ch] text-[14px] leading-6 text-steel">
        The old classifier treats every error as currently blocking. Eventually due errors would mark healthy accounts as blocked.
      </p>
      <div className="font-mono text-[13px] font-medium text-ice-cyan">src/webhook.mjs:16</div>
      <pre
        className="max-w-full overflow-x-auto border border-cloud/12 bg-[#0c1626] p-3 font-mono text-[13px] leading-6 text-cloud/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal-blue"
        aria-label="Evidence from src/webhook.mjs line 16"
        tabIndex={0}
      >{`status: (account.requirements?.errors ?? []).length > 0
  ? 'blocked'
  : 'active',`}</pre>
      <p className="text-[13px] leading-6 text-steel">
        Investigation citations: src/webhook.mjs:7-10, src/webhook.mjs:16, test/webhook.test.mjs:10-13.
      </p>
    </div>
  );
}

function FixEvidence(): ReactNode {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusTag tone="pass">source + regression test</StatusTag>
        <ArtifactMeta>verified patch</ArtifactMeta>
      </div>
      <h3 className="text-xl font-semibold tracking-[-0.02em] text-cloud">The repair preserves the new distinction</h3>
      <p className="max-w-[56ch] text-[14px] leading-6 text-steel">
        Only errors outside eventually_due block the account. New tests cover eventually due errors alone and alongside currently due errors.
      </p>
      <DiffPanel
        file="src/webhook.mjs"
        before={[
          "status: (account.requirements?.errors ?? []).length > 0",
          "  ? 'blocked'",
          "  : 'active',",
        ]}
        after={[
          "const hasBlockingError = errors.some(",
          "  (error) => !eventuallyDueSet.has(error.requirement),",
          ");",
          "status: hasBlockingError ? 'blocked' : 'active',",
        ]}
      />
      <div className="grid gap-1 border-t border-cloud/12 pt-3 font-mono text-[12px] sm:grid-cols-2">
        <div><span className="font-semibold text-drift-teal">+12 / -5</span> <span className="text-steel">src/webhook.mjs</span></div>
        <div><span className="font-semibold text-drift-teal">+13 / -0</span> <span className="text-steel">test/webhook.test.mjs</span></div>
      </div>
    </div>
  );
}

function ProofEvidence(): ReactNode {
  const results: ReadonlyArray<{ gate: string; result: string; detail: string; tone: StatusTone }> = [
    { gate: 'red', result: 'pass', detail: 'Original code fails the new regression test', tone: 'pass' },
    { gate: 'green', result: 'pass', detail: 'Fixed code passes the suite', tone: 'pass' },
    { gate: 'conformance', result: 'pass', detail: 'Every impacted read exists in the new contract', tone: 'pass' },
    { gate: 'test integrity', result: 'preserved', detail: 'The detecting test was not weakened', tone: 'pass' },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusTag tone="pass">proven</StatusTag>
        <ArtifactMeta>3 OF 3 GATES PASSED</ArtifactMeta>
      </div>
      <h3 className="text-xl font-semibold tracking-[-0.02em] text-cloud">The engine accepts the fix</h3>
      <p className="max-w-[56ch] text-[14px] leading-6 text-steel">
        The agent supplied the patch. Independent checks decided whether it counted as proven.
      </p>
      <GateList gates={results} />
      <p className="text-[14px] font-semibold text-cloud">
        Draft PR #5 opened for human review. <span className="font-normal text-steel">main stayed untouched.</span>
      </p>
    </div>
  );
}

function ActiveEvidence({ id }: { id: ProofTabId }): ReactNode {
  if (id === 'change') return <ChangeEvidence />;
  if (id === 'impact') return <ImpactEvidence />;
  if (id === 'fix') return <FixEvidence />;
  return <ProofEvidence />;
}

/** The overlapping color planes behind the hero. */
function ColorBands(): ReactNode {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <span className="absolute -left-[12%] -top-[35%] h-[165%] w-[42%] animate-band-left bg-coral dark:bg-coral-night"></span>
      <span className="absolute left-[30%] -top-[30%] h-[160%] w-[13%] animate-band-right bg-band-orange dark:bg-orange-night"></span>
      <span className="absolute -right-[4%] -top-[30%] h-[155%] w-[20%] animate-band-right bg-acid dark:bg-acid-night"></span>
    </div>
  );
}

/**
 * Drift problem section. Composed as a wide coral plane with an editorial
 * column and an offset artifact, so it never repeats the row-list layout.
 */
function DriftProblemSection(): ReactNode {
  return (
    <section id="drift" tabIndex={-1} aria-labelledby="drift-title" className="scroll-mt-6 relative overflow-hidden bg-coral py-20 text-cream outline-none dark:bg-coral-night sm:py-24">
      <span className="pointer-events-none absolute -left-[6%] top-[18%] h-[70%] w-[26%] -rotate-6 bg-band-orange opacity-70 dark:bg-orange-night" aria-hidden="true"></span>
      <div className="relative mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-12 px-5 sm:px-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] lg:gap-16 lg:px-10">
        <div>
          <p className={`${MONO_LABEL} mb-5 font-medium text-acid`}>the problem</p>
          <h2 id="drift-title" className="max-w-[16ch] text-balance text-[clamp(2.6rem,4.6vw,4.5rem)] font-extrabold leading-[0.94] tracking-[-0.04em]">
            Your API changed. Your code did not.
          </h2>
          <p className="mt-6 max-w-[46ch] text-lg leading-8 text-cream/85">
            Providers ship breaking changes on their schedule. Most teams find out from an alert, a ticket, or an incident, long after the deploy that carried the assumption.
          </p>
          <div className="mt-10">
            <DriftNotice>
              <span className="font-semibold text-cream">The dangerous ones are silent.</span> A field that keeps its name and type but changes meaning compiles cleanly, type-checks cleanly, and passes every test you already wrote.
            </DriftNotice>
          </div>
        </div>
        <div className="grid gap-0">
          {DRIFT_MODES.map((item, index) => (
            <div
              key={item.mode}
              className={`grid gap-2 border-t border-cream/30 py-5 sm:grid-cols-[52px_180px_minmax(0,1fr)] sm:items-baseline sm:gap-5 ${
                index === DRIFT_MODES.length - 1 ? 'border-b' : ''
              }`}
            >
              <span className="font-mono text-sm text-acid">0{index + 1}</span>
              <h3 className="text-xl font-extrabold tracking-[-0.02em]">{item.mode}</h3>
              <p className="text-[15px] leading-6 text-cream/80">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * How it works. Composed as a horizontal pipeline with numbered editorial
 * rows, deliberately unlike the two-row lists elsewhere.
 */
function HowItWorksSection(): ReactNode {
  return (
    <section id="how-it-works" tabIndex={-1} aria-labelledby="how-title" className="scroll-mt-6 border-b-2 border-poster-ink/20 py-20 outline-none dark:border-cream/20 sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
          <div>
            <SectionHeading
              id="how-title"
              kicker="how it works"
              title="From provider diff to reviewed fix."
              body="A changelog tells you what the provider shipped. Inifore records what your code assumes, then carries that evidence through detection, repair, and proof."
            />
          </div>
          <ol className="grid gap-0">
            {PROCESS_STEPS.map((step) => (
              <li key={step.number} className={`grid gap-3 border-t-2 py-6 sm:grid-cols-[64px_minmax(0,1fr)] sm:gap-6 ${LIGHT_BORDER}`}>
                <span className="font-mono text-2xl font-bold text-cobalt dark:text-acid">{step.number}</span>
                <div>
                  <h3 className="text-2xl font-extrabold tracking-[-0.025em]">{step.title}</h3>
                  <p className={`mt-2 max-w-[58ch] text-base leading-7 ${LIGHT_SOFT}`}>{step.body}</p>
                  <p className={`mt-3 font-mono text-[13px] ${LIGHT_MUTED}`}>{step.evidence}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/**
 * Before and after. Full-bleed midnight plane carrying a real product-layer
 * diff, the workflow pipeline, and the gate results.
 */
function RepairSection(): ReactNode {
  return (
    <section id="repair" tabIndex={-1} aria-labelledby="repair-title" className="scroll-mt-6 bg-midnight py-20 text-cloud outline-none sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-16">
          <div>
            <p className={`${MONO_LABEL} mb-5 font-medium text-drift-teal`}>before / after</p>
            <h2 id="repair-title" className="max-w-[18ch] text-balance text-[clamp(2.6rem,4.6vw,4.5rem)] font-extrabold leading-[0.94] tracking-[-0.04em] text-cloud">
              The patch and the proof ship together.
            </h2>
            <p className="mt-6 max-w-[50ch] text-lg leading-8 text-steel">
              The agent edits the source and adds a regression test. Both are checked by gates that run outside the agent, so a plausible-looking diff cannot talk its way into your repository.
            </p>
            <div className="mt-10">
              <PipelineStrip
                stages={[
                  { label: 'step 01', value: 'detect', state: 'watching' },
                  { label: 'step 02', value: 'match', state: 'deterministic' },
                  { label: 'step 03', value: 'repair', state: 'agent' },
                  { label: 'step 04', value: 'prove', state: 'gated', tone: 'pass' },
                ]}
              />
            </div>
          </div>
          <ProductPanel label="remediation patch" meta={<StatusTag tone="pass">verified</StatusTag>} className="lg:rotate-1">
            <DiffPanel
              file="src/webhook.mjs"
              before={[
                "status: (account.requirements?.errors ?? []).length > 0",
                "  ? 'blocked'",
                "  : 'active',",
              ]}
              after={[
                "const hasBlockingError = errors.some(",
                "  (error) => !eventuallyDueSet.has(error.requirement),",
                ");",
                "status: hasBlockingError ? 'blocked' : 'active',",
              ]}
            />
            <div className="border-t border-cloud/12 px-4 py-3 font-mono text-[12px] text-steel">
              regression test added: test/webhook.test.mjs
            </div>
          </ProductPanel>
        </div>
      </div>
    </section>
  );
}

/**
 * Verification. The gate list on a cobalt plane with an acid verdict block,
 * matching the poster-like treatment of the hero.
 */
function VerificationSection(): ReactNode {
  return (
    <section id="proof-model" tabIndex={-1} aria-labelledby="gates-title" className="scroll-mt-6 bg-cobalt py-20 text-cream outline-none dark:bg-cobalt-night sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <SectionHeading
          inverted
          id="gates-title"
          kicker="verification"
          title="The agent does not grade its own work."
          body="The engine collects the evidence and decides whether the fix counts. Each gate answers a different question, so a plausible patch cannot talk its way into your repository."
        />
        <div className="mt-14 grid gap-x-10 gap-y-8 md:grid-cols-2 xl:grid-cols-4">
          {GATES.map((gate) => (
            <div key={gate.name} className="border-t border-cream/40 pt-5">
              <h3 className="text-2xl font-extrabold tracking-[-0.025em]">{gate.name}</h3>
              <p className="mt-2 font-mono text-sm text-acid">{gate.result}</p>
              <p className="mt-4 text-base leading-7 text-cream/80">{gate.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-14 border-2 border-poster-ink bg-acid px-6 py-6 text-poster-ink shadow-[6px_6px_0_rgba(17,21,15,.3)] sm:px-8">
          <p className="max-w-[68ch] text-2xl font-extrabold leading-8 tracking-[-0.02em]">
            Any failed gate means unproven. Inifore stops before a pull request.
          </p>
        </div>
      </div>
    </section>
  );
}

/**
 * Use cases. Four overlapping editorial blocks on an acid plane, offset so
 * the section reads as a printed spread rather than a card grid.
 */
function UseCasesSection(): ReactNode {
  return (
    <section id="use-cases" tabIndex={-1} aria-labelledby="cases-title" className="scroll-mt-6 relative overflow-hidden bg-acid py-20 text-poster-ink outline-none dark:bg-acid-night dark:text-cream sm:py-24">
      <span className="pointer-events-none absolute -right-[8%] -top-[20%] h-[120%] w-[34%] rotate-6 bg-coral opacity-85 dark:bg-coral-night" aria-hidden="true"></span>
      <div className="relative mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <div>
            <p className={`${MONO_LABEL} mb-5 font-medium`}>where it applies</p>
            <h2 id="cases-title" className="max-w-[15ch] text-balance text-[clamp(2.6rem,4.6vw,4.5rem)] font-extrabold leading-[0.94] tracking-[-0.04em]">
              Four places drift hides.
            </h2>
            <p className="mt-6 max-w-[44ch] text-lg leading-8 text-black/75">
              Every one of them is a place where the code compiles, the test suite is green, and the assumption is still wrong.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {USE_CASES.map((useCase, index) => (
              <article
                key={useCase.label}
                className={`border-2 border-poster-ink bg-ticket p-5 text-poster-ink shadow-[6px_6px_0_rgba(17,21,15,.28)] dark:border-cream/25 dark:bg-ticket-night dark:text-cream ${
                  index % 2 === 1 ? 'sm:mt-8' : ''
                }`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-xl font-extrabold tracking-[-0.02em]">{useCase.label}</h3>
                  <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-black/45 dark:text-cream/45">{useCase.scope}</span>
                </div>
                <p className="mt-3 text-[15px] leading-6 text-black/75 dark:text-cream/75">{useCase.body}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Supported sources. A product-layer table, since this is factual capability
 * information rather than marketing copy.
 */
function ProvidersSection(): ReactNode {
  return (
    <section id="providers" tabIndex={-1} aria-labelledby="providers-title" className="scroll-mt-6 py-20 outline-none sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-16">
          <div>
            <SectionHeading
              id="providers-title"
              kicker="sources"
              title="Structured where the provider is structured."
              body="Inifore ships a provider registry. Where a provider publishes a machine-readable spec, detection binds at field level. Where it publishes prose, detection still runs but the evidence is weaker, and the interface says so."
            />
          </div>
          <ProductPanel label="provider registry" meta={<ArtifactMeta>{PROVIDER_SOURCES.length} sources</ArtifactMeta>}>
            <ul className="divide-y divide-cloud/10">
              {PROVIDER_SOURCES.map((source) => (
                <li key={source.provider} className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_150px_120px] sm:items-center sm:gap-4">
                  <span className="font-mono text-[13px] font-medium text-cloud">{source.provider}</span>
                  <span className="font-mono text-[12px] text-steel">{source.kind}</span>
                  <span>
                    <StatusTag tone={source.verified ? 'info' : 'idle'}>{source.detail}</StatusTag>
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-cloud/12 px-4 py-3 text-[12px] leading-5 text-steel">
              Any OpenAPI, Swagger, or AsyncAPI document can be added as a source for a provider that is not in the registry.
            </p>
          </ProductPanel>
        </div>
      </div>
    </section>
  );
}

/**
 * Differentiation. A comparison expressed as paired editorial columns so it
 * never reads as a generic feature grid.
 */
function DifferentiationSection(): ReactNode {
  return (
    <section id="difference" tabIndex={-1} aria-labelledby="difference-title" className="scroll-mt-6 border-y-2 border-poster-ink/20 bg-ticket py-20 text-poster-ink outline-none dark:border-cream/20 dark:bg-ticket-night dark:text-cream sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <SectionHeading
          id="difference-title"
          kicker="positioning"
          title="What this replaces, and what it does not."
          body="Most tooling in this space stops at the changelog. Inifore starts at your source code and ends at a verdict."
        />
        <div className="mt-14 grid gap-0 border-t-2 border-poster-ink/30 dark:border-cream/25">
          {DIFFERENTIATION.map((row) => (
            <div key={row.vs} className="grid gap-3 border-b border-poster-ink/15 py-6 dark:border-cream/15 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] sm:gap-10">
              <p className="font-mono text-[13px] uppercase tracking-[0.1em] text-black/45 dark:text-cream/45">{row.vs}</p>
              <p className="text-lg font-bold leading-7 tracking-[-0.015em]">{row.ours}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * Trust and limits. Cream plane with a wide two-column layout so it stays
 * distinct from the numbered lists above and below it.
 */
function TrustSection(): ReactNode {
  return (
    <section id="trust" tabIndex={-1} aria-labelledby="trust-title" className="scroll-mt-6 py-20 outline-none sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <SectionHeading
          id="trust-title"
          kicker="boundaries"
          title="Automation with a hard stop."
          body="Inifore can investigate and repair in the background, but the boundaries stay visible. You control the repository, the credentials, and the merge."
        />
        <div className="mt-14 grid gap-x-12 gap-y-8 lg:grid-cols-2">
          {TRUST_ROWS.map((row) => (
            <div key={row.title} className={`border-t-2 pt-5 ${LIGHT_BORDER}`}>
              <h3 className="text-2xl font-extrabold tracking-[-0.025em]">{row.title}</h3>
              <p className={`mt-3 max-w-[52ch] text-base leading-7 ${LIGHT_SOFT}`}>{row.body}</p>
            </div>
          ))}
        </div>
        <details className={`mt-12 border-t-2 pt-6 ${LIGHT_BORDER}`}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-xl font-extrabold tracking-[-0.02em] text-cobalt focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cobalt dark:text-acid dark:focus-visible:outline-acid">
            Read the current technical limits
          </summary>
          <ul className={`mt-5 max-w-[70ch] list-disc space-y-3 pl-5 text-base leading-7 ${LIGHT_SOFT}`}>
            <li>Structured provider specs give the strongest impact evidence. Prose changelogs cannot always bind to code.</li>
            <li>Static discovery can miss dynamic or indirect data flow.</li>
            <li>Proof covers your tests and contract conformance, not live production behavior.</li>
          </ul>
        </details>
      </div>
    </section>
  );
}

/**
 * FAQ. A two-column definition list on a midnight plane, using the product
 * typeface because it is reference material.
 */
function FaqSection(): ReactNode {
  return (
    <section id="faq" tabIndex={-1} aria-labelledby="faq-title" className="scroll-mt-6 bg-midnight py-20 text-cloud outline-none sm:py-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
          <div>
            <p className={`${MONO_LABEL} mb-5 font-medium text-ice-cyan`}>questions</p>
            <h2 id="faq-title" className="max-w-[12ch] text-balance text-[clamp(2.6rem,4.6vw,4.5rem)] font-extrabold leading-[0.94] tracking-[-0.04em] text-cloud">
              Direct answers.
            </h2>
          </div>
          <dl className="divide-y divide-cloud/12 border-t border-cloud/12">
            {FAQS.map((item) => (
              <div key={item.q} className="grid gap-2 py-5 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:gap-8">
                <dt className="text-lg font-bold leading-7 tracking-[-0.015em] text-cloud">{item.q}</dt>
                <dd className="text-[15px] leading-7 text-steel">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

export function LandingPage(): ReactNode {
  const { theme, toggle } = usePublicTheme();

  useEffect(() => {
    const previous = document.title;
    document.title = 'Inifore | API changes, fixed with proof';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className={theme === 'dark' ? 'dark' : ''}>
      <div className="color-field min-h-screen bg-cream font-display text-poster-ink antialiased selection:bg-acid selection:text-poster-ink dark:bg-field-night dark:text-cream">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-acid focus:px-4 focus:py-2 focus:text-poster-ink"
          onClick={(event) => {
            event.preventDefault();
            document.getElementById('main-content')?.focus();
          }}
        >
          Skip to content
        </a>
        <header className="border-b border-cream/35 bg-cobalt text-cream dark:bg-cobalt-night">
          <div className="mx-auto flex min-h-20 max-w-[1440px] items-center gap-5 px-5 sm:px-8 lg:px-10">
            <a
              href="#/"
              className="flex items-center gap-2.5 text-lg font-extrabold tracking-[-0.025em] text-cream no-underline"
              aria-label="Inifore home"
              onClick={(event) => {
                event.preventDefault();
                window.scrollTo({ top: 0, behavior: 'auto' });
              }}
            >
              <span className="inline-flex items-end gap-[3px] text-acid" aria-hidden="true">
                <span className="h-4 w-[5px] bg-current"></span>
                <span className="h-2.5 w-[5px] bg-current opacity-50"></span>
              </span>
              Inifore
            </a>
            <nav className="ml-auto items-center gap-6 text-sm font-semibold max-lg:hidden lg:flex" aria-label="Landing page">
              <SectionLink target="drift" className="text-cream/80 hover:text-cream">Problem</SectionLink>
              <SectionLink target="how-it-works" className="text-cream/80 hover:text-cream">How it works</SectionLink>
              <SectionLink target="repair" className="text-cream/80 hover:text-cream">Repair</SectionLink>
              <SectionLink target="proof-model" className="text-cream/80 hover:text-cream">Proof gates</SectionLink>
              <SectionLink target="faq" className="text-cream/80 hover:text-cream">FAQ</SectionLink>
            </nav>
            <button
              type="button"
              className="ml-auto min-h-11 border border-cream/40 bg-cream/10 px-3 text-sm font-semibold text-cream/90 transition-colors hover:bg-cream/20 hover:text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acid active:scale-[0.97] lg:ml-0"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-pressed={theme === 'dark'}
              onClick={toggle}
            >
              {theme === 'dark' ? 'Light mode' : 'Dark mode'}
            </button>
            <StartAction className="max-sm:hidden" />
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="outline-none">
          {/* Hero: poster composition with overlapping color planes. */}
          <section id="proof" tabIndex={-1} aria-labelledby="hero-title" className="relative scroll-mt-6 overflow-hidden bg-cobalt text-cream outline-none dark:bg-cobalt-night">
            <ColorBands />
            <div className="pointer-events-none absolute inset-0 bg-black/15" aria-hidden="true"></div>
            <div className="relative z-10 mx-auto grid max-w-[1440px] grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-20 pt-14 sm:px-8 lg:grid-cols-[minmax(0,1fr)_470px] lg:px-10 lg:pb-24 lg:pt-20">
              <div>
                <p className={`${MONO_LABEL} mb-6 inline-block bg-cobalt/85 font-medium text-acid`}>provider drift detection</p>
                <h1 id="hero-title" className="animate-title-in text-[clamp(2.75rem,8.5vw,8rem)] font-extrabold leading-[0.86] tracking-[-0.04em] [text-shadow:0_3px_24px_rgba(0,0,0,.22)]">
                  API changes.<br />Fixed with proof.
                </h1>
                <p className="mt-7 max-w-[46ch] text-lg font-medium leading-7 [text-shadow:0_2px_12px_rgba(0,0,0,.3)]">
                  Find the exact line a provider change breaks, then test the repair before opening a draft PR.
                </p>
                <div className="mt-8 flex flex-col items-start gap-4 sm:flex-row">
                  <StartAction className="w-full sm:w-auto" />
                  <SectionLink target="repair" className={`${SECONDARY_BUTTON} w-full no-underline sm:w-auto`}>
                    See a real patch
                  </SectionLink>
                </div>
                <dl className="mt-12 grid max-w-[650px] grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
                  {PROCESS_STEPS.map((step) => (
                    <div key={step.number} className="border-t border-cream/50 pt-3">
                      <dt className="font-mono text-xs">{step.number}</dt>
                      <dd className="mt-1 font-bold">{step.title.split(' ')[0]}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="lg:rotate-2 lg:transition-transform lg:hover:rotate-0">
                <ProofExplorer />
              </div>
            </div>
          </section>

          <DriftProblemSection />
          <HowItWorksSection />
          <RepairSection />
          <VerificationSection />
          <UseCasesSection />
          <ProvidersSection />
          <DifferentiationSection />
          <TrustSection />
          <FaqSection />

          {/* Final CTA: coral plane with an angled acid wedge. */}
          <section aria-labelledby="start-title" className="relative overflow-hidden border-t-2 border-poster-ink/20 bg-coral text-cream dark:border-cream/20 dark:bg-coral-night">
            <span className="pointer-events-none absolute -right-10 -top-24 h-[150%] w-40 rotate-12 bg-acid dark:bg-acid-night" aria-hidden="true"></span>
            <div className="relative mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-10 px-5 py-20 sm:px-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:px-10">
              <div>
                <p className={`${MONO_LABEL} mb-5 font-medium text-acid`}>start</p>
                <h2 id="start-title" className="max-w-[18ch] text-balance text-[clamp(3rem,5.5vw,5.75rem)] font-extrabold leading-[0.92] tracking-[-0.04em]">
                  Keep the fix. Keep the evidence.
                </h2>
                <p className="mt-6 max-w-[58ch] text-lg leading-8 text-cream/85">
                  Run locally with <span className="font-mono text-base">npm run app</span> on Node 24 or newer. Connect a folder or a GitHub repository, then watch the first contract.
                </p>
              </div>
              <StartAction className="w-full sm:w-auto" />
            </div>
          </section>
        </main>

        <footer className="bg-poster-ink text-cream">
          <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-5 py-9 text-sm sm:px-8 md:flex-row md:items-center md:justify-between lg:px-10">
            <div>
              <div className="text-lg font-extrabold">Inifore</div>
              <div className="mt-1 text-cream/60">Proof before pull requests.</div>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <SectionLink target="proof" className="text-cream/70 hover:text-cream">Change record</SectionLink>
              <SectionLink target="how-it-works" className="text-cream/70 hover:text-cream">How it works</SectionLink>
              <SectionLink target="faq" className="text-cream/70 hover:text-cream">FAQ</SectionLink>
              <a href="#/login" className="font-bold text-acid">Sign in</a>
              <span className="text-cream/60">2026</span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
