import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
    ArrowRight,
    ArrowUpRight,
    Check,
    Circle,
} from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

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

const steps = [
    {
        number: "01",
        eyebrow: "DETECT",
        title: "Detect upstream API changes",
        description:
            "We monitor provider specifications and compare new versions against recorded contracts. Changes are classified as breaking, potentially impactful, or non-breaking — never just a raw count.",
        output: "Breaking / potentially impactful / non-breaking",
    },
    {
        number: "02",
        eyebrow: "TRACE",
        title: "Trace changes to your code",
        description:
            "Changed fields are matched to exact source locations in your repository. You see the file, the line, and the confidence — not a vague “might be affected”.",
        output: "File, line and match confidence",
    },
    {
        number: "03",
        eyebrow: "REPAIR",
        title: "Propose a focused fix",
        description:
            "Inifore prepares a patch for the affected call sites. Every fix passes red/green/conformance gates before it becomes a draft PR. You review before anything lands.",
        output: "Patch + three verification gates",
    },
];

const available = [
    {
        title: "API change detection",
        description:
            "Stripe, Twilio, OpenAI and other third-party providers",
    },
    {
        title: "Source-code impact tracing",
        description: "Changed fields mapped to exact file:line locations",
    },
    {
        title: "Proven remediation",
        description: "Red/green/conformance gates on every proposed fix",
    },
];

const planned = [
    {
        title: "Automatic PR merge",
        description: "Planned — humans always review first",
    },
    {
        title: "Hosted model inference",
        description: "Planned — currently BYOK only",
    },
];

export default function ProductPage() {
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
                {/* Hero — primary CTA sits above the fold */}
                <section id="top" className="relative overflow-hidden">
                    <div
                        aria-hidden
                        className="il-ledger-bg pointer-events-none absolute inset-0"
                    />
                    <div className="il-wrap relative pt-10 pb-16 sm:pt-14 sm:pb-20">
                        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="inline-flex items-center gap-2.5 text-(--accent-text)">
                                <span className="h-[7px] w-[7px] bg-(--accent)" />
                                Product / Overview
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
                                        to="/how-it-works"
                                        className="il-btn-secondary max-[520px]:w-full"
                                    >
                                        See how it works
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
                                        Stripe, Twilio, OpenAI and other
                                        third-party APIs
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

                {/* How the loop works */}
                <section
                    id="loop"
                    className="border-t border-(--line) bg-(--bg)"
                >
                    <div className="il-wrap il-section">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="text-(--accent-text)">
                                The loop
                            </span>
                            <span className="text-(--quiet)">
                                Detect → trace → repair
                            </span>
                        </div>
                        <h2 className="mt-8 mb-0 max-w-[820px] text-[clamp(32px,4.4vw,52px)] leading-[1] font-semibold tracking-[-0.05em]">
                            A change is only useful when it reaches{" "}
                            <span className="il-serif text-(--accent-text)">
                                the line that broke.
                            </span>
                        </h2>

                        <div className="mt-10 grid border-y border-(--line) md:grid-cols-3">
                            {steps.map((step) => (
                                <article
                                    key={step.number}
                                    className="flex flex-col border-b border-(--line) py-7 last:border-b-0 md:border-r md:border-b-0 md:px-7 md:py-8 md:first:pl-0 md:last:border-r-0 md:last:pr-0"
                                >
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="font-mono text-[11px] tracking-[0.08em] text-(--accent-text)">
                                            {step.number}
                                        </span>
                                        <span className="font-mono text-[9px] tracking-[0.14em] text-(--accent-text) uppercase">
                                            {step.eyebrow}
                                        </span>
                                    </div>
                                    <h3 className="mt-5 mb-0 font-display text-[clamp(21px,1.9vw,28px)] leading-[1.08] font-medium tracking-[-0.04em] text-(--text)">
                                        {step.title}
                                    </h3>
                                    <p className="mt-3 mb-0 text-[13.5px] leading-[1.7] text-(--muted)">
                                        {step.description}
                                    </p>
                                    <div className="mt-auto pt-7">
                                        <div className="border-t border-(--line) pt-3">
                                            <span className="block font-mono text-[9px] tracking-[0.12em] text-(--quiet) uppercase">
                                                Output
                                            </span>
                                            <span className="mt-1.5 block text-[12px] leading-[1.55] text-(--muted)">
                                                {step.output}
                                            </span>
                                        </div>
                                    </div>
                                </article>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Capabilities — available vs planned */}
                <section
                    id="capabilities"
                    className="il-invert border-y border-(--line)"
                >
                    <div className="il-wrap il-section">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="text-(--accent-text)">
                                04 / Capabilities
                            </span>
                            <span className="text-(--quiet)">
                                Shipped vs roadmap
                            </span>
                        </div>
                        <h2 className="mt-8 mb-0 max-w-[760px] text-[clamp(32px,4.4vw,52px)] leading-[1.02] font-semibold tracking-[-0.05em]">
                            What works today.{" "}
                            <span className="il-serif text-(--accent-text)">
                                What is still planned.
                            </span>
                        </h2>

                        <div className="mt-10 grid gap-10 lg:grid-cols-[1.25fr_0.75fr] lg:gap-14">
                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--ok) uppercase">
                                    <Check size={13} />
                                    Available now
                                </h3>
                                <div className="mt-4 border-b border-(--line)">
                                    {available.map((item) => (
                                        <div
                                            key={item.title}
                                            className="flex items-start gap-4 border-t border-(--line) py-5"
                                        >
                                            <span className="mt-0.5 grid h-[20px] w-[20px] shrink-0 place-items-center border border-(--ok) bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-(--ok)">
                                                <Check size={12} />
                                            </span>
                                            <div>
                                                <div className="text-[14px] font-semibold text-(--text)">
                                                    {item.title}
                                                </div>
                                                <div className="mt-1 text-[12.5px] leading-[1.6] text-(--muted)">
                                                    {item.description}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div>
                                <h3 className="m-0 flex items-center gap-2.5 font-mono text-[10px] tracking-[0.14em] text-(--quiet) uppercase">
                                    <Circle size={11} />
                                    Planned
                                </h3>
                                <div className="mt-4 border-b border-(--line)">
                                    {planned.map((item) => (
                                        <div
                                            key={item.title}
                                            className="border-t border-(--line) py-5"
                                        >
                                            <div className="text-[14px] font-semibold text-(--text)">
                                                {item.title}
                                            </div>
                                            <div className="mt-1 text-[12.5px] leading-[1.6] text-(--muted)">
                                                {item.description}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                <p className="mt-4 m-0 text-[12px] leading-[1.65] text-(--quiet)">
                                    Planned items are not shipped yet. Inifore
                                    opens draft pull requests and leaves the
                                    merge decision to a human.
                                </p>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Closing CTA */}
                <section id="start" className="relative overflow-hidden">
                    <div
                        aria-hidden
                        className="il-ledger-bg pointer-events-none absolute inset-0"
                    />
                    <div className="il-wrap il-section relative">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-(--line) pb-4 font-mono text-[9.5px] tracking-[0.14em] uppercase">
                            <span className="text-(--accent-text)">
                                Start here
                            </span>
                            <span className="text-(--quiet)">
                                Walk through it on your stack
                            </span>
                        </div>
                        <div className="mt-8 grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-end lg:gap-14">
                            <h2 className="m-0 text-[clamp(36px,5.4vw,74px)] leading-[0.95] font-semibold tracking-[-0.055em]">
                                Put the next change{" "}
                                <span className="il-serif block text-(--accent-text)">
                                    on the record.
                                </span>
                            </h2>
                            <div>
                                <p className="m-0 max-w-[440px] text-[14px] leading-[1.7] text-(--muted)">
                                    Talk through your stack and see how a
                                    breaking API change moves from detection to
                                    a proven, reviewable draft PR.
                                </p>
                                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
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
                            </div>
                        </div>
                    </div>
                </section>
            </main>
            <Footer />
        </div>
    );
}
