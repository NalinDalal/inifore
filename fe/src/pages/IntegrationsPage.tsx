import Footer from "../components/Footer";
import Navbar from "../components/Navbar";
import {
    Check,
    ArrowUpRight,
    ArrowRight,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const CAL_LINK = "https://cal.com/nerdev";

function initialTheme(): "dark" | "light" {
    try {
        const saved = window.localStorage.getItem("inifore-public-theme");
        if (saved === "dark" || saved === "light") return saved;
    } catch {
        return "dark";
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
}

export default function IntegrationsPage() {
    const [theme, setTheme] = useState<"dark" | "light">(initialTheme);

    useEffect(() => {
        try {
            window.localStorage.setItem("inifore-public-theme", theme);
            document.documentElement.dataset.theme = theme;
            document.documentElement.dataset.landingTheme = theme;
        } catch {
            // Storage can be unavailable in private browsing.
        }
    }, [theme]);

    return (
        <div className={`inifore-landing ${theme}`}>
            <a
                href="#main"
                className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-[60] focus:bg-(--accent) focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-(--accent-ink)"
            >
                Skip to content
            </a>
            <Navbar
                theme={theme}
                onToggleTheme={() =>
                    setTheme(theme === "dark" ? "light" : "dark")
                }
            />
            <main id="main">
                {/* Hero */}
                <section id="top" className="relative overflow-hidden">
                    <div
                        aria-hidden
                        className="il-ledger-bg pointer-events-none absolute inset-0"
                    />
                    <div className="il-wrap relative pt-10 pb-16 sm:pt-14 sm:pb-20">
                        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="inline-flex items-center gap-2.5 text-(--accent-text)">
                                <span className="h-[7px] w-[7px] bg-(--accent)" />
                                Product / Integrations
                            </span>
                            <span className="text-(--quiet)">
                                Draft PRs only · No auto-merge
                            </span>
                        </div>

                        <h1 className="mt-9 mb-0 text-[clamp(38px,7vw,92px)] leading-[0.95] font-semibold tracking-[-0.055em] text-(--text) sm:mt-11">
                            <span className="block">
                                API change intelligence
                            </span>
                            <span className="il-serif block text-(--accent-text)">
                                for engineering teams.
                            </span>
                        </h1>

                        <div className="mt-9 grid gap-8 border-t border-(--line) pt-7 sm:mt-11 lg:grid-cols-[1.2fr_0.8fr] lg:gap-12">
                            <div>
                                <p className="max-w-[580px] text-[16px] leading-[1.7] text-(--muted) sm:text-[17.5px]">
                                    Inifore watches third-party API contracts,
                                    detects breaking changes, finds where your
                                    code calls them, generates focused repairs,
                                    proves each fix with deterministic gates,
                                    and opens a pull request you review.
                                </p>
                                <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                                    <a
                                        href={CAL_LINK}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="il-btn-primary max-[520px]:w-full"
                                    >
                                        Schedule a conversation
                                        <ArrowUpRight size={16} />
                                    </a>
                                    <Link
                                        to="/pricing"
                                        className="il-btn-secondary max-[520px]:w-full"
                                    >
                                        See pricing
                                        <ArrowRight size={15} />
                                    </Link>
                                </div>
                                <p className="mt-4 font-mono text-[9.5px] tracking-[0.08em] text-(--quiet) uppercase">
                                    No auto-merge · Every fix is a draft PR
                                </p>
                            </div>

                            <dl className="m-0 grid content-start border-t border-(--line) font-mono text-[10px] tracking-[0.06em] uppercase lg:border-t-0">
                                <div className="grid grid-cols-[96px_1fr] gap-4 border-b border-(--line) py-3.5">
                                    <dt className="text-(--quiet)">Watches</dt>
                                    <dd className="m-0 text-(--muted)">
                                        Third-party APIs: Stripe, Twilio, OpenAI
                                        and others
                                    </dd>
                                </div>
                                <div className="grid grid-cols-[96px_1fr] gap-4 border-b border-(--line) py-3.5">
                                    <dt className="text-(--quiet)">Finds</dt>
                                    <dd className="m-0 text-(--muted)">
                                        Exact file and line affected in your
                                        repo
                                    </dd>
                                </div>
                                <div className="grid grid-cols-[96px_1fr] gap-4 border-b border-(--line) py-3.5">
                                    <dt className="text-(--quiet)">Proves</dt>
                                    <dd className="m-0 text-(--muted)">
                                        Red, green and conformance gates on
                                        every fix
                                    </dd>
                                </div>
                                <div className="grid grid-cols-[96px_1fr] gap-4 py-3.5">
                                    <dt className="text-(--quiet)">Ships</dt>
                                    <dd className="m-0 text-(--muted)">
                                        A draft PR for a human to review
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </div>
                </section>

                {/* How we differ from the rest */}
                <section
                    id="differ"
                    className="border-t border-(--line) bg-(--bg) il-invert"
                >
                    <div className="il-wrap il-section">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="text-(--accent-text)">
                                How we differ
                            </span>
                            <span className="text-(--quiet)">
                                From the competition
                            </span>
                        </div>
                        <h2 className="mt-8 mb-0 max-w-[760px] text-[clamp(32px,4.4vw,52px)] leading-[1.02] font-semibold tracking-[-0.05em]">
                            Inifore vs. the field.
                            <span className="il-serif text-(--accent-text)">
                                What you get that they don't.
                            </span>
                        </h2>

                        <div className="mt-10 grid gap-6 lg:grid-cols-2">
                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--ok) uppercase">
                                    <Check size={13} />
                                    Change detection → repair
                                </h3>
                                <p className="mt-4 text-[13px] leading-[1.6] text-(--muted)">
                                    Most tools stop at monitoring or diff generation.
                                    Inifore actually proposes fixes, proves them
                                    with red/green/conformance gates, and opens a
                                    draft PR — all automatically.
                                </p>
                            </div>
                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--ok) uppercase">
                                    <Check size={13} />
                                    Proof-gated PRs
                                </h3>
                                <p className="mt-4 text-[13px] leading-[1.6] text-(--muted)">
                                    Every fix passes through deterministic gates
                                    before it becomes a draft PR. The evidence is
                                    attached, not assumed. Competing tools either
                                    suggest changes without proof or require manual
                                    gate-building.
                                </p>
                            </div>
                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--ok) uppercase">
                                    <Check size={13} />
                                    BYOK model inference
                                </h3>
                                <p className="mt-4 text-[13px] leading-[1.6] text-(--muted)">
                                    Bring your own model key. No vendor lock-in,
                                    no hosted inference you don't control. Most
                                    competitors require their cloud or a paid tier.
                                </p>
                            </div>
                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--ok) uppercase">
                                    <Check size={13} />
                                    Human-in-the-loop
                                </h3>
                                <p className="mt-4 text-[13px] leading-[1.6] text-(--muted)">
                                    Draft PRs are always reviewable. The agent does
                                    not grade its own work — humans keep the final
                                    say. This is a core principle, not an afterthought.
                                </p>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Provider grid */}
                <section
                    id="providers"
                    className="il-invert border-y border-(--line)"
                >
                    <div className="il-wrap il-section">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="text-(--accent-text)">
                                Supported providers
                            </span>
                            <span className="text-(--quiet)">
                                Verified or roadmap
                            </span>
                        </div>
                        <h2 className="mt-8 mb-0 max-w-[760px] text-[clamp(32px,4.4vw,52px)] leading-[1.02] font-semibold tracking-[-0.05em]">
                            APIs Inifore monitors.
                            <span className="il-serif text-(--accent-text)">
                                Verified providers are live; others are on the
                                roadmap.
                            </span>
                        </h2>

                        <div className="mt-10 grid gap-6 lg:grid-cols-3 max-[900px]:grid-cols-2 max-[640px]:grid-cols-1">
                            <div className="border border-(--line) bg-(--surface) p-[24px] rounded-none lg:rounded-none">
                                <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                    Payments
                                </div>
                                <div className="space-y-[16px]">
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--cyan)">✓</span>
                                        <div className="text-[12px] font-semibold text-(--text)">Stripe</div>
                                        <div className="text-[11px] text-(--muted)">Payments API · Schema comparison</div>
                                    </div>
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--cyan)">✓</span>
                                        <div className="text-[12px] font-semibold text-(--text)">Twilio</div>
                                        <div className="text-[11px] text-(--muted)">Communications API</div>
                                    </div>
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--cyan)">✓</span>
                                        <div className="text-[12px] font-semibold text-(--text)">OpenAI</div>
                                        <div className="text-[11px] text-(--muted)">Chat completions API</div>
                                    </div>
                                </div>
                            </div>

                            <div className="border border-(--line) bg-(--surface) p-[24px] rounded-none lg:rounded-none">
                                <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                    Developer platforms
                                </div>
                                <div className="space-y-[16px]">
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                        <div className="text-[12px] font-semibold text-(--text)">GitHub</div>
                                        <div className="text-[11px] text-(--muted)">REST & GraphQL API · Planned</div>
                                    </div>
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                        <div className="text-[12px] font-semibold text-(--text)">Cloudflare</div>
                                        <div className="text-[11px] text-(--muted)">Workers API · Planned</div>
                                    </div>
                                </div>
                            </div>

                            <div className="border border-(--line) bg-(--surface) p-[24px] rounded-none lg:rounded-none">
                                <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                    Communications
                                </div>
                                <div className="space-y-[16px]">
                                    <div className="flex items-center gap-[10px] border-b border-(--line) pb-[12px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                        <div className="text-[12px] font-semibold text-(--text)">SendGrid</div>
                                        <div className="text-[11px] text-(--muted)">Email API · Planned</div>
                                    </div>
                                    <div className="flex items-center gap-[10px]">
                                        <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                        <div className="text-[12px] font-semibold text-(--text)">Slack</div>
                                        <div className="text-[11px] text-(--muted)">Events API · Planned</div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="mt-6 p-[24px] border border-(--line) bg-[color-mix(in_srgb,var(--cyan)_4%,var(--surface))]">
                            <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                                NEED A PROVIDER?
                            </div>
                            <p className="mb-[16px] text-[12px] leading-[1.7] text-(--muted)">
                                Don't see your API provider? Tell us which third-party
                                APIs your code depends on and we'll prioritise them.
                            </p>
                            <a
                                href="mailto:admin@nerdev.in"
                                className="inline-flex items-center gap-2 text-[12px] font-semibold text-(--text) hover:text-(--cyan)"
                            >
                                admin@nerdev.in
                            </a>
                        </div>
                    </div>
                </section>
            </main>
            <Footer />
        </div>
    );
}
