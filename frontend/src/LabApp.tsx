import { useState, type ReactNode } from 'react';

type Direction = 'signal' | 'night' | 'color';
type TicketTone = 'paper' | 'night';

const DIRECTIONS: ReadonlyArray<{ id: Direction; name: string; note: string }> = [
  { id: 'signal', name: 'Signal Blast', note: 'Acid poster, collision beams, hard proof docket' },
  { id: 'night', name: 'Night Shift', note: 'Dark control room, spotlight, dimensional console' },
  { id: 'color', name: 'Color Field', note: 'Broad color bands, editorial scale, tilted artifact' },
];

const GATES = ['RED PASS', 'GREEN PASS', 'CONFORMANCE PASS'] as const;
const LOGIN_URL = '/app.html#/login';

function getInitialDirection(): Direction {
  const value = new URLSearchParams(window.location.search).get('direction');
  return value === 'night' || value === 'color' ? value : 'signal';
}

function Brand({ dark = false }: { dark?: boolean }): ReactNode {
  return (
    <span className={`inline-flex items-center gap-2.5 text-lg font-bold tracking-[-0.025em] ${dark ? 'text-cream' : ''}`}>
      <span className="inline-flex items-end gap-[3px]" aria-hidden="true">
        <span className="h-4 w-[5px] bg-current"></span>
        <span className="h-2.5 w-[5px] bg-current opacity-50"></span>
      </span>
      Inifore
    </span>
  );
}

function Beams({ className }: { className: string }): ReactNode {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <span className={`absolute left-1/2 top-1/2 h-44 w-[2px] animate-beam-one ${className}`}></span>
      <span className={`absolute left-1/2 top-1/2 h-44 w-[2px] animate-beam-two ${className}`}></span>
    </div>
  );
}

function GateList({ tone }: { tone: TicketTone }): ReactNode {
  return (
    <div className="space-y-2">
      {GATES.map((gate) => (
        <div key={gate} className={`flex items-center justify-between gap-4 border-b pb-2 font-mono text-xs ${tone === 'night' ? 'border-white/10' : 'border-black/15'}`}>
          <span>{gate}</span>
          <span className={tone === 'night' ? 'text-ops-mint' : 'font-bold'}>PASS</span>
        </div>
      ))}
    </div>
  );
}

function ProofTicket({ tone, className = '' }: { tone: TicketTone; className?: string }): ReactNode {
  const night = tone === 'night';
  return (
    <article
      id={night ? undefined : 'evidence'}
      className={`w-full border-2 p-5 sm:p-6 ${
        night
          ? 'border-white/15 bg-ops-panel text-cream'
          : 'border-poster-ink bg-white text-poster-ink shadow-[8px_8px_0_#11150f]'
      } ${className}`}
    >
      <div className={`flex items-start justify-between gap-4 border-b pb-4 ${night ? 'border-white/15' : 'border-black/20'}`}>
        <div>
          <p className="font-mono text-xs font-medium tracking-[0.08em]">CHANGE RECORD 001</p>
          <p className={`mt-2 font-mono text-xs ${night ? 'text-cream/60' : 'text-black/55'}`}>STRIPE / ACCOUNT.UPDATED</p>
        </div>
        <span className={`border px-2 py-1 font-mono text-xs font-bold ${night ? 'border-ops-mint/30 bg-ops-mint/10 text-ops-mint' : 'border-poster-ink bg-acid'}`}>
          PROVEN
        </span>
      </div>
      <div className="py-5">
        <p className={`font-mono text-xs ${night ? 'text-ops-mint' : 'font-bold'}`}>src/webhook.mjs:16</p>
        <pre className={`mt-3 overflow-x-auto p-3 font-mono text-xs leading-5 ${night ? 'bg-black/25 text-cream/75' : 'bg-poster-ink text-acid'}`} tabIndex={0} aria-label="Affected source line">
{`status: errors.length > 0
  ? 'blocked'
  : 'active'`}
        </pre>
      </div>
      <GateList tone={tone} />
      <div className={`mt-5 flex items-end justify-between gap-4 border-t pt-4 ${night ? 'border-white/15' : 'border-black/20'}`}>
        <div>
          <p className={`font-mono text-xs ${night ? 'text-cream/55' : 'text-black/55'}`}>DELIVERY</p>
          <p className="mt-1 text-2xl font-extrabold tracking-[-0.04em]">DRAFT PR #5</p>
        </div>
        <p className={`text-right font-mono text-xs ${night ? 'text-cream/55' : 'text-black/55'}`}>main untouched</p>
      </div>
    </article>
  );
}

function SignalBlast(): ReactNode {
  return (
    <section className="relative min-h-[820px] overflow-hidden bg-acid font-display text-poster-ink">
      <Beams className="bg-poster-ink" />
      <header className="relative z-20 mx-auto flex min-h-20 max-w-[1440px] items-center gap-6 border-b-2 border-poster-ink px-5 sm:px-8 lg:px-10">
        <a href="/lab.html" aria-label="Inifore design lab"><Brand /></a>
        <nav className="ml-auto items-center gap-6 text-sm font-semibold max-sm:hidden sm:flex" aria-label="Signal Blast concept">
          <a className="text-inherit" href="#evidence">Proof record</a>
          <a className="text-inherit" href="/app.html#/login">Sign in</a>
        </nav>
        <a className="ml-auto border-2 border-poster-ink bg-poster-ink px-4 py-2 text-sm font-bold text-acid sm:ml-0" href={LOGIN_URL}>Start with a repo</a>
      </header>
      <div className="relative z-10 mx-auto grid max-w-[1440px] items-center gap-12 px-5 pb-20 pt-14 sm:px-8 lg:grid-cols-[1.12fr_.88fr] lg:px-10 lg:pb-24 lg:pt-20">
        <div>
          <h1 className="animate-title-in text-[clamp(3.4rem,5.8vw,6.5rem)] font-extrabold leading-[0.88] tracking-[-0.04em]">
            API changes.<br />Fixed with proof.
          </h1>
          <p className="mt-7 max-w-[47ch] text-lg font-medium leading-7">
            Find the exact line a provider change breaks, then test the repair before opening a draft PR.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-5">
            <a className="inline-flex min-h-12 items-center justify-center border-2 border-poster-ink bg-poster-ink px-6 text-base font-bold text-acid shadow-[4px_4px_0_rgba(17,21,15,.25)] transition-transform duration-150 ease-spring hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5" href={LOGIN_URL}>
              Start with a repo
            </a>
            <a className="border-b-2 border-poster-ink py-2 text-base font-bold" href="#evidence">Inspect the proof</a>
          </div>
        </div>
        <div className="relative flex justify-center lg:justify-end">
          <div className="absolute inset-x-8 bottom-[-18px] top-10 -rotate-3 border-2 border-poster-ink bg-coral" aria-hidden="true"></div>
          <ProofTicket tone="paper" className="relative z-10 max-w-[470px] animate-panel-in" />
        </div>
      </div>
      <dl className="relative z-10 grid grid-cols-2 border-t-2 border-poster-ink bg-poster-ink text-acid md:grid-cols-4">
        {[
          ['1', 'BREAKING CHANGE'],
          ['2', 'FILES PATCHED'],
          ['3', 'GATES PASSED'],
          ['0', 'AUTO MERGES'],
        ].map(([value, label]) => (
          <div key={label} className="border-r border-acid/25 px-5 py-5 last:border-r-0 sm:px-8">
            <dd className="text-3xl font-extrabold tabular-nums">{value}</dd>
            <dt className="mt-1 font-mono text-xs tracking-[0.08em]">{label}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

function NightShift(): ReactNode {
  return (
    <section className="relative min-h-[860px] overflow-hidden bg-ops font-display text-cream">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(143,255,208,0.14),transparent_65%)]" aria-hidden="true"></div>
      <Beams className="bg-ops-mint" />
      <header className="relative z-20 mx-5 mt-5 flex min-h-14 items-center gap-5 rounded-full border border-white/15 bg-white/[0.06] px-5 backdrop-blur-xl sm:mx-auto sm:max-w-[1180px] sm:px-6">
        <a href="/lab.html" aria-label="Inifore design lab"><Brand dark /></a>
        <nav className="ml-auto items-center gap-6 text-sm text-cream/65 max-sm:hidden sm:flex" aria-label="Night Shift concept">
          <a className="text-inherit" href="#evidence">Evidence</a>
          <a className="text-inherit" href="/app.html#/login">Sign in</a>
        </nav>
        <a className="ml-auto rounded-full bg-ops-mint px-4 py-2 text-sm font-bold text-ops sm:ml-0" href={LOGIN_URL}>Start with a repo</a>
      </header>
      <div className="relative z-10 mx-auto max-w-[1200px] px-5 pb-20 pt-16 text-center sm:px-8 lg:pt-20">
        <h1 className="animate-title-in text-[clamp(3.5rem,6.4vw,6.8rem)] font-extrabold leading-[0.9] tracking-[-0.04em]">
          API changes.<br />Fixed with proof.
        </h1>
        <p className="mx-auto mt-6 max-w-[54ch] text-lg leading-7 text-cream/65">
          Find the exact line a provider change breaks, then test the repair before opening a draft PR.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a className="inline-flex min-h-12 items-center rounded-full bg-ops-mint px-6 font-bold text-ops transition-transform duration-150 ease-spring hover:-translate-y-0.5 active:scale-[0.97]" href={LOGIN_URL}>
            Start with a repo
          </a>
          <a className="inline-flex min-h-12 items-center rounded-full border border-white/20 px-6 font-semibold text-cream transition-colors duration-150 hover:bg-white/[0.06] active:scale-[0.97]" href="#evidence">
            Inspect the proof
          </a>
        </div>
        <div id="evidence" className="mt-14 animate-console-in rounded-[28px] border border-white/10 bg-white/[0.06] p-2 text-left shadow-[0_30px_90px_rgba(0,0,0,.35)]">
          <div className="rounded-[20px] border border-white/10 bg-ops-panel p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-5">
              <div>
                <p className="font-mono text-xs tracking-[0.08em] text-ops-mint">STRIPE / ACCOUNT.UPDATED</p>
                <p className="mt-2 text-xl font-bold">Change record 001</p>
              </div>
              <span className="rounded-full border border-ops-mint/25 bg-ops-mint/10 px-3 py-1 font-mono text-xs text-ops-mint">PROVEN</span>
            </div>
            <div className="grid gap-7 py-7 lg:grid-cols-[.85fr_1.2fr_.95fr]">
              <div>
                <p className="font-mono text-xs text-cream/45">DETERMINISTIC IMPACT</p>
                <p className="mt-3 font-mono text-sm text-ops-mint">src/webhook.mjs:16</p>
                <p className="mt-3 text-sm leading-6 text-cream/60">The provider field resolves to one affected webhook classifier.</p>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/25 p-4 font-mono text-xs leading-6 text-cream/75" tabIndex={0} aria-label="Affected source line">
{`status: errors.length > 0
  ? 'blocked'
  : 'active'`}
              </pre>
              <GateList tone="night" />
            </div>
            <div className="grid grid-cols-2 border-t border-white/10 pt-5 sm:grid-cols-4">
              {['Detect', 'Match', 'Repair', 'Prove'].map((step, index) => (
                <div key={step} className="border-l border-white/10 px-3 first:border-l-0 first:pl-0">
                  <p className="font-mono text-xs text-ops-mint">0{index + 1}</p>
                  <p className="mt-1 text-sm font-semibold">{step}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-6 font-mono text-xs text-cream/40">DRAFT PR #5 / MAIN UNTOUCHED</p>
      </div>
    </section>
  );
}

function ColorBands(): ReactNode {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <span className="absolute -left-[12%] -top-[35%] h-[165%] w-[42%] animate-band-left bg-coral"></span>
      <span className="absolute left-[30%] -top-[30%] h-[160%] w-[13%] animate-band-right bg-[#a85500]"></span>
      <span className="absolute -right-[4%] -top-[30%] h-[155%] w-[20%] animate-band-right bg-acid"></span>
    </div>
  );
}

function ColorField(): ReactNode {
  return (
    <section className="relative min-h-[860px] overflow-hidden bg-cobalt font-display text-cream">
      <ColorBands />
      <div className="pointer-events-none absolute inset-0 bg-black/15" aria-hidden="true"></div>
      <header className="relative z-20 mx-auto flex min-h-20 max-w-[1440px] items-center gap-6 border-b border-cream/35 bg-cobalt px-5 sm:px-8 lg:px-10">
        <a href="/lab.html" aria-label="Inifore design lab"><Brand dark /></a>
        <nav className="ml-auto items-center gap-6 text-sm font-semibold max-sm:hidden sm:flex" aria-label="Color Field concept">
          <a className="text-inherit" href="#evidence">Proof record</a>
          <a className="text-inherit" href="/app.html#/login">Sign in</a>
        </nav>
        <a className="ml-auto bg-cream px-4 py-2 text-sm font-bold text-poster-ink sm:ml-0" href={LOGIN_URL}>Start with a repo</a>
      </header>
      <div className="relative z-10 mx-auto max-w-[1440px] px-5 pb-20 pt-14 sm:px-8 lg:px-10 lg:pt-16">
        <h1 className="animate-title-in max-w-[1300px] text-[clamp(3.6rem,7.6vw,8rem)] font-extrabold leading-[0.86] tracking-[-0.04em] [text-shadow:0_3px_24px_rgba(0,0,0,.22)]">
          API changes.<br />Fixed with proof.
        </h1>
        <div className="mt-10 grid items-end gap-12 lg:grid-cols-[minmax(0,1fr)_440px]">
          <div>
            <p className="max-w-[46ch] text-lg font-medium leading-7 [text-shadow:0_2px_12px_rgba(0,0,0,.3)]">
              Find the exact line a provider change breaks, then test the repair before opening a draft PR.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-4">
              <a className="inline-flex min-h-12 items-center bg-cream px-6 font-bold text-poster-ink transition-transform duration-150 ease-spring hover:-translate-y-1 active:translate-y-0" href={LOGIN_URL}>
                Start with a repo
              </a>
              <a className="inline-flex min-h-12 items-center border border-cream px-6 font-bold text-cream transition-colors duration-150 hover:bg-cream hover:text-cobalt active:scale-[0.97]" href="#evidence">
                Inspect the proof
              </a>
            </div>
            <div className="mt-12 grid max-w-[650px] grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
              {['Detect', 'Match', 'Repair', 'Prove'].map((step, index) => (
                <div key={step} className="border-t border-cream/50 pt-3">
                  <p className="font-mono text-xs">0{index + 1}</p>
                  <p className="mt-1 font-bold">{step}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="[perspective:1000px]">
            <ProofTicket tone="paper" className="animate-panel-in transition-transform duration-300 ease-spring hover:-translate-y-2 hover:rotate-0" />
          </div>
        </div>
      </div>
    </section>
  );
}

export function LabApp(): ReactNode {
  const [direction, setDirection] = useState<Direction>(getInitialDirection);
  const [run, setRun] = useState(0);
  const selected = DIRECTIONS.find((item) => item.id === direction) ?? DIRECTIONS[0];

  const choose = (next: Direction): void => {
    setDirection(next);
    setRun((value) => value + 1);
    const url = new URL(window.location.href);
    url.searchParams.set('direction', next);
    window.history.replaceState(null, '', url);
  };

  return (
    <div className="min-h-screen bg-[#e9e9e5] p-3 font-display text-[#20221f] sm:p-5">
      <div className="mx-auto max-w-[1500px]">
        <header className="mb-4 flex flex-col gap-4 rounded-xl border border-black/10 bg-[#f8f8f5] p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="font-mono text-xs font-medium tracking-[0.08em]">INIFORE / DESIGN LAB</p>
            <p className="mt-1 text-sm text-black/55">Three visual directions. Same product evidence. No production changes.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {DIRECTIONS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={direction === item.id}
                className={`min-h-10 rounded-md border px-3 text-sm font-semibold transition-colors duration-150 ${
                  direction === item.id
                    ? 'border-black bg-black text-white'
                    : 'border-black/15 bg-transparent hover:bg-black/[0.05]'
                }`}
                onClick={() => choose(item.id)}
              >
                0{index + 1} {item.name}
              </button>
            ))}
            <button
              type="button"
              className="min-h-10 rounded-md border border-black/15 px-3 text-sm font-semibold hover:bg-black/[0.05]"
              onClick={() => setRun((value) => value + 1)}
            >
              Replay motion
            </button>
            <a className="ml-1 py-2 text-sm font-semibold underline underline-offset-4" href="/app.html">Current page</a>
          </div>
        </header>
        <div className="mb-3 flex flex-col gap-1 px-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p className="text-sm font-semibold">{selected?.name}</p>
          <p className="text-right text-sm text-black/50">{selected?.note}</p>
        </div>
        <main key={`${direction}-${run}`} className="overflow-hidden rounded-xl border border-black/15 bg-white shadow-[0_16px_50px_rgba(0,0,0,.09)]">
          {direction === 'signal' ? <SignalBlast /> : direction === 'night' ? <NightShift /> : <ColorField />}
        </main>
        <p className="px-1 py-4 text-sm text-black/50">
          Motion plays once per selection or replay. Reduced-motion settings keep every state readable without animation.
        </p>
      </div>
    </div>
  );
}
