import {
    useEffect,
    useRef,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
    type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import LandingDemo from "./LandingDemo";
import {
    ArrowUpRight,
    ArrowRight,
    X,
    ScanSearch,
    GitCompareArrows,
    Crosshair,
    Wrench,
    FlaskConical,
    ShieldCheck,
    Check,
} from "lucide-react";
import Navbar from "./Navbar";
import Footer from "./Footer";
// GSAP for enhanced animations
import { gsap } from "gsap";

type Step = {
    id: string;
    number: string;
    title: string;
    eyebrow: string;
    description: string;
    detail: string;
    output: string;
    icon: typeof ScanSearch;
};

const steps: Step[] = [
    {
        id: "scan",
        number: "01",
        title: "Scan",
        eyebrow: "KNOW YOUR CONTRACTS",
        description: "Map the provider fields your code actually depends on.",
        detail: "Inifore reads the provider specification and inspects your repository to build a map between external contract fields and the places your code consumes them. It starts with what exists, not what a changelog says might matter.",
        output: "Provider schema + source usage map",
        icon: ScanSearch,
    },
    {
        id: "detect",
        number: "02",
        title: "Detect",
        eyebrow: "FIND THE CHANGE",
        description: "Compare provider contracts and isolate what changed.",
        detail: "When a provider specification changes, Inifore compares the recorded contract with the new one. It classifies the difference and keeps the evidence attached to the changed field.",
        output: "A structured change record",
        icon: GitCompareArrows,
    },
    {
        id: "trace",
        number: "03",
        title: "Trace",
        eyebrow: "CONNECT CHANGE TO CODE",
        description: "Find the source locations that read the changed field.",
        detail: "A provider change only matters to your application when your code depends on it. Inifore connects changed fields to matching source locations and reports the match confidence instead of hiding uncertainty.",
        output: "Affected files, lines and confidence",
        icon: Crosshair,
    },
    {
        id: "repair",
        number: "04",
        title: "Repair",
        eyebrow: "PREPARE A FIX",
        description: "Investigate the impact and prepare a focused repair.",
        detail: "The agent uses the change and impact evidence to investigate a repair. The result is a proposed patch, not an automatic merge. Your team stays in control of what enters the codebase.",
        output: "A reviewable code diff",
        icon: Wrench,
    },
    {
        id: "verify",
        number: "05",
        title: "Verify",
        eyebrow: "EARN THE CLAIM",
        description:
            "Run the checks that establish whether the repair is proven.",
        detail: "The repair is checked against the original failure, the fixed behaviour and the updated provider contract. A failed gate means the change remains unproven.",
        output: "Red, green and conformance results",
        icon: FlaskConical,
    },
    {
        id: "review",
        number: "06",
        title: "Review",
        eyebrow: "HUMAN IN CONTROL",
        description:
            "Get the evidence and patch together in a draft pull request.",
        detail: "The final record brings the provider change, affected code, proposed repair and verification results into one place. A human reviews and decides what happens next.",
        output: "Draft pull request for human review",
        icon: ShieldCheck,
    },
];

const proofTabs = [
    {
        id: "change",
        label: "CHANGE",
        title: "Stripe changes requirements.errors",
        body: "A structured provider-spec comparison identifies a breaking change. Not a guess inferred from a changelog.",
        meta: "SOURCE · PROVIDER SPEC",
    },
    {
        id: "impact",
        label: "IMPACT",
        title: "One source line is affected",
        body: "webhook.mjs line 16 reads requirements.errors. The field is bound to the exact source location.",
        meta: "SOURCE · REPOSITORY MATCH",
    },
    {
        id: "repair",
        label: "REPAIR",
        title: "The patch distinguishes eventually due errors",
        body: "The repair changes the blocking condition and adds a regression test for an eventually due error. Draft PR #5 opened for human review.",
        meta: "SOURCE · PROPOSED DIFF",
    },
    {
        id: "proof",
        label: "PROOF",
        title: "3 OF 3 GATES PASSED",
        body: "The original test failed before the fix, the fixed code passes, and every read conforms to the new spec.",
        meta: "SOURCE · RECORDED TEST RUN",
    },
];

const problemRows = [
    {
        letter: "A",
        title: "A provider ships a change.",
        body: "A field is renamed, removed, retyped, or its meaning changes.",
        tag: "UPSTREAM",
        tone: "text-(--warn)",
    },
    {
        letter: "B",
        title: "Your code keeps doing what it did yesterday.",
        body: "Your integration may still compile. The dependency changed; your assumptions did not.",
        tag: "SILENT",
        tone: "text-(--quiet)",
    },
    {
        letter: "C",
        title: "Someone has to connect the dots.",
        body: "Find the affected usage, understand the behavioural impact, make a repair, and prove it works.",
        tag: "MANUAL",
        tone: "text-(--accent-text)",
    },
];

const limits = [
    {
        number: "01",
        title: "The agent does not grade its own work.",
        body: "Detection, matching and verification gates are separate from the repair agent.",
    },
    {
        number: "02",
        title: "Any failed gate means unproven.",
        body: "No silent delivery, no automatic merge, no pretending a partial result passed.",
    },
    {
        number: "03",
        title: "Static discovery can miss dynamic or indirect data flow.",
        body: "Tests and conformance checks do not prove live production behaviour.",
    },
    {
        number: "04",
        title: "Humans keep the final say.",
        body: "Inifore prepares a draft pull request. Your team decides whether to merge it.",
    },
];

const comparison = [
    {
        q: "“The provider changed something.”",
        label: "Change",
        answer: "the contract difference is recorded.",
    },
    {
        q: "“Does our code use it?”",
        label: "Impact",
        answer: "matching source usage is identified.",
    },
    {
        q: "“Where do we need to fix it?”",
        label: "Repair",
        answer: "a focused patch is prepared.",
    },
    {
        q: "“How do we know the fix is safe?”",
        label: "Proof",
        answer: "verification results travel with the change.",
    },
];

const tickerItems = [
    "API CHANGES LAND",
    "YOUR CODE ADAPTS",
    "DETECTED FROM THE CONTRACT",
    "TRACED TO THE EXACT LINE",
    "REPAIRED IN A DRAFT PR",
    "PROVEN BY THREE SEPARATE GATES",
    "A HUMAN REVIEWS",
];

const githubHref = "/api/v1/auth/github?next=%2F";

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

function Kicker({
    index,
    children,
}: {
    index: string;
    children: ReactNode;
}) {
    return (
        <div className="flex items-center gap-3 font-mono text-[9.5px] font-medium tracking-[0.16em] text-(--muted) uppercase">
            <span className="inline-flex h-[20px] items-center border border-(--line-strong) px-1.5 text-(--accent-text)">
                {index}
            </span>
            <span>{children}</span>
            <span aria-hidden className="h-[1px] w-10 bg-(--line-strong)" />
        </div>
    );
}

function visualForStep(index: number) {
    if (index === 0) {
        return (
            <div className="flex items-center gap-1">
                {Array.from({ length: 8 }).map((_, i) => (
                    <span
                        key={i}
                        className="h-[7px] w-[7px] border border-(--line-strong)"
                        style={{
                            background: i < 5 ? "var(--accent)" : "transparent",
                            opacity: 1 - i * 0.08,
                        }}
                    />
                ))}
            </div>
        );
    }
    if (index === 1) {
        return (
            <div className="space-y-1 font-mono text-[10px] uppercase tracking-[0.04em]">
                <div className="text-(--quiet)">− old field</div>
                <div className="text-(--accent-text)">+ new contract</div>
                <div className="text-(--muted)">~ changed type</div>
            </div>
        );
    }
    if (index === 2) {
        return (
            <div className="font-mono text-[10.5px] text-(--muted)">
                <span className="text-(--quiet)">src/</span>webhook.mjs
                <b className="text-(--accent-text)">:16</b>
            </div>
        );
    }
    if (index === 3) {
        return (
            <div className="space-y-1 font-mono text-[10px] uppercase tracking-[0.04em]">
                <div className="text-(--danger)">− old condition</div>
                <div className="text-(--ok)">+ corrected logic</div>
            </div>
        );
    }
    if (index === 4) {
        return (
            <div className="flex items-center gap-3 font-mono text-[10px]">
                <b className="text-(--ok)">✓ ✓ ✓</b>
                <span className="text-(--quiet) uppercase">3 / 3 gates</span>
            </div>
        );
    }
    return (
        <div className="flex items-center gap-3 font-mono text-[10px] uppercase">
            <span className="border border-(--accent) px-2 py-0.5 text-(--accent-text)">
                PR
            </span>
            <span className="text-(--muted)">Draft · human review</span>
        </div>
    );
}

function ProofArtifact({ id }: { id: string }) {
    if (id === "change") {
        return (
            <div className="il-code overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                    <span className="truncate">stripe/openapi.json</span>
                    <span className="shrink-0 text-(--warn)">
                        Breaking · field removed
                    </span>
                </div>
                <div className="px-4 py-4 font-mono text-[11.5px] leading-[1.85] sm:text-[12px]">
                    <div className="text-(--quiet)">200.data.object</div>
                    <div className="mt-1 text-(--text)">
                        requirements.
                        <span className="bg-[color-mix(in_srgb,var(--warn)_16%,transparent)] px-1 text-(--warn)">
                            errors
                        </span>
                    </div>
                    <div className="mt-3 border-t border-(--line) pt-3 text-[10.5px] text-(--muted)">
                        FIELD · breaking change · removed from response
                    </div>
                </div>
            </div>
        );
    }

    if (id === "impact") {
        return (
            <div className="il-code overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                    <span>src/webhook.mjs:16</span>
                    <span className="shrink-0">Line 16</span>
                </div>
                <div className="overflow-x-auto px-4 py-3 font-mono text-[11px] leading-[1.9] sm:text-[11.5px]">
                    <div className="flex">
                        <span className="mr-4 w-5 shrink-0 text-right text-(--quiet)">
                            14
                        </span>
                        <span className="text-(--muted)">
                            const account = event.data.object;
                        </span>
                    </div>
                    <div className="flex">
                        <span className="mr-4 w-5 shrink-0 text-right text-(--quiet)">
                            15
                        </span>
                        <span className="text-(--muted)">
                            const errors =
                        </span>
                    </div>
                    <div className="-mx-2 flex border-l-2 border-(--accent) bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-2 text-(--text)">
                        <span className="mr-4 w-5 shrink-0 text-right text-(--accent-text)">
                            16
                        </span>
                        <span className="whitespace-pre">
                            {"  "}account.requirements?.errors ?? []
                        </span>
                    </div>
                </div>
                <div className="border-t border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.06em] text-(--accent-text) uppercase">
                    ↑ Matched field: requirements.errors
                </div>
            </div>
        );
    }

    if (id === "repair") {
        return (
            <div className="il-code overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                    <span className="truncate">Patch summary</span>
                    <span className="shrink-0">2 files changed</span>
                </div>
                <div className="py-2.5 font-mono text-[11px] leading-[1.9] sm:text-[11.5px]">
                    <div className="bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] px-4 text-(--danger)">
                        {"- const blocked = errors.length > 0;"}
                    </div>
                    <div className="bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-4 text-(--ok)">
                        {"+ const blocked = currently_due.length > 0;"}
                    </div>
                    <div className="bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-4 text-(--ok)">
                        {"+ test: 'treats eventually_due as non-blocking'"}
                    </div>
                    <div className="mt-2.5 border-t border-(--line) px-4 pt-3 text-[10.5px] text-(--muted)">
                        Draft PR #5 · ready for human review
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="il-code overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                <span>Verification gates</span>
                <span className="shrink-0 text-(--ok)">3 / 3 passed</span>
            </div>
            <div className="px-4 py-1">
                {["Red gate", "Green gate", "Conformance gate"].map((gate) => (
                    <div
                        key={gate}
                        className="flex items-center gap-3 border-b border-(--line) py-3 font-mono text-[11px] text-(--muted) last:border-b-0"
                    >
                        <span className="grid h-[18px] w-[18px] shrink-0 place-items-center border border-(--ok) bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-(--ok)">
                            <Check size={11} />
                        </span>
                        <span>{gate}</span>
                        <strong className="ml-auto font-mono text-[9px] font-medium tracking-[0.1em] text-(--ok) uppercase">
                            Pass
                        </strong>
                    </div>
                ))}
            </div>
        </div>
    );
}

export default function HomePage() {
    const [activeStep, setActiveStep] = useState<Step | null>(null);
    const [active, setActive] = useState(proofTabs[0].id);
    const [theme, setTheme] = useState<"dark" | "light">(initialTheme);
    const ActiveStepIcon = activeStep?.icon;
    const dialogRef = useRef<HTMLDivElement>(null);
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const activeIndex = proofTabs.findIndex((tab) => tab.id === active);

    useEffect(() => {
        try {
            window.localStorage.setItem("inifore-public-theme", theme);
            document.documentElement.dataset.theme = theme;
            document.documentElement.dataset.landingTheme = theme;
        } catch {
            // Storage can be unavailable in private browsing.
        }
    }, [theme]);

    const moveTab = (index: number) => {
        setActive(proofTabs[index].id);
        tabRefs.current[index]?.focus();
    };

    const onTabKeyDown = (
        event: ReactKeyboardEvent<HTMLButtonElement>,
        index: number,
    ) => {
        if (event.key === "ArrowRight") {
            event.preventDefault();
            moveTab((index + 1) % proofTabs.length);
        } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            moveTab((index - 1 + proofTabs.length) % proofTabs.length);
        } else if (event.key === "Home") {
            event.preventDefault();
            moveTab(0);
        } else if (event.key === "End") {
            event.preventDefault();
            moveTab(proofTabs.length - 1);
        }
    };

    useEffect(() => {
        if (!activeStep) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setActiveStep(null);
        };
        window.addEventListener("keydown", onKey);
        dialogRef.current?.focus();
        return () => window.removeEventListener("keydown", onKey);
    }, [activeStep]);

    // GSAP hero entrance: headline animates in on mount (respects prefers-reduced-motion)
    useEffect(() => {
        // Respect reduced-motion preference
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            // Still ensure elements are visible, just no animation
            const h1 = document.querySelector('#top h1');
            if (h1) {
                const spans = h1.querySelectorAll('span.block') as NodeListOf<HTMLElement>;
                spans.forEach((span) => {
                    span.style.transition = 'none';
                    span.style.opacity = '1';
                    span.style.transform = 'none';
                });
            }
            return;
        }

        const raf = window.requestAnimationFrame(() => {
            const h1 = document.querySelector('#top h1');
            if (!h1) return;
            const spans = h1.querySelectorAll('span.block') as NodeListOf<HTMLElement>;
            // Stagger entrance: first span immediately, rest with delay
            spans.forEach((span, i) => {
                gsap.fromTo(
                    span,
                    { opacity: 0, y: 20 },
                    {
                        opacity: 1,
                        y: 0,
                        duration: 0.5,
                        ease: "power2.out",
                        delay: i * 0.15,
                        overwrite: "auto",
                    }
                );
            });
        });
        return () => {
            window.cancelAnimationFrame(raf);
        };
    }, []);

// GSAP proof tabs entrance: 4 tab buttons animate in sequence on mount
    useEffect(() => {
        // Respect reduced-motion preference
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const tabs = document.querySelectorAll('#proof-tab-change, #proof-tab-impact, #proof-tab-repair, #proof-tab-proof') as NodeListOf<HTMLElement>;
            tabs.forEach((tab) => {
                if (tab) {
                    tab.style.transition = 'none';
                    tab.style.opacity = '1';
                    tab.style.transform = 'none';
                }
            });
            return;
        }

        const raf = window.requestAnimationFrame(() => {
            const tabs = document.querySelectorAll('#proof-tab-change, #proof-tab-impact, #proof-tab-repair, #proof-tab-proof') as NodeListOf<HTMLElement>;
            tabs.forEach((tab, i) => {
                if (tab) {
                    gsap.fromTo(
                        tab,
                        { opacity: 0, y: 20, scale: 0.95 },
                        {
                            opacity: 1,
                            y: 0,
                            scale: 1,
                            duration: 0.5,
                            ease: "power2.out",
                            delay: i * 0.12,
                            overwrite: "auto",
                        }
                    );
                }
            });
        });
        return () => {
            window.cancelAnimationFrame(raf);
        };
    }, []);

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
                            <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-(--muted)">
                                <span className="h-[7px] w-[7px] bg-(--accent)" />
                                Dependabot for APIs
                                <span className="text-(--quiet)">/</span>
                                <span className="text-(--accent-text)">
                                    It proves the fix first
                                </span>
                            </span>
                            <span className="text-(--quiet)">
                                Issue 01 — API change ledger
                            </span>
                        </div>

                        <h1 className="mt-9 mb-0 text-[clamp(44px,8vw,114px)] leading-[0.93] font-semibold tracking-[-0.055em] text-(--text) sm:mt-11">
                            <span className="block">API changes land.</span>
                            <span className="il-serif block text-(--accent-text)">
                                Your code adapts.
                            </span>
                            <span className="il-outline block">
                                Automatically.
                            </span>
                        </h1>

                        <div className="mt-9 grid gap-8 border-t border-(--line) pt-7 sm:mt-11 lg:grid-cols-[1.15fr_0.85fr] lg:items-end lg:gap-12">
                            <p className="max-w-[580px] text-[16px] leading-[1.7] text-(--muted) sm:text-[17.5px]">
                                inifore watches the third-party APIs you build
                                on. When a contract breaks, it finds the
                                affected code, writes the fix, proves it with
                                real gates, and opens a draft PR for you to
                                review.
                            </p>
                            <div className="flex flex-col items-start gap-4 lg:items-end">
                                <div className="flex w-full flex-col gap-3 sm:flex-row lg:justify-end">
                                    <a
                                        href={githubHref}
                                        className="il-btn-primary max-[520px]:w-full"
                                    >
                                        Connect a repository
                                        <ArrowUpRight size={16} />
                                    </a>
                                    <a
                                        href="#proof"
                                        className="il-btn-secondary max-[520px]:w-full"
                                    >
                                        See a real change
                                        <ArrowRight size={15} />
                                    </a>
                                </div>
                                <div className="flex flex-wrap gap-x-5 gap-y-2 font-mono text-[9.5px] tracking-[0.04em] text-(--quiet) uppercase lg:justify-end">
                                    <span className="inline-flex items-center gap-1.5">
                                        <Check
                                            size={12}
                                            className="text-(--ok)"
                                        />
                                        Draft PRs only
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <Check
                                            size={12}
                                            className="text-(--ok)"
                                        />
                                        No auto-merge
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <Check
                                            size={12}
                                            className="text-(--ok)"
                                        />
                                        Priced per repo
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="mt-12 sm:mt-14">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[9.5px] tracking-[0.12em] text-(--quiet) uppercase">
                                <span>
                                    Fig. 01 — A recorded change, start to finish
                                </span>
                                <span className="hidden sm:inline">
                                    Auto-plays · click a stage to inspect
                                </span>
                            </div>
                            <LandingDemo />
                        </div>
                    </div>
                </section>

                {/* Ticker */}
                <div
                    aria-hidden
                    className="il-ticker border-y border-(--line-strong) bg-(--accent) py-2.5 text-(--accent-ink)"
                >
                    <div className="il-ticker-track font-mono text-[10px] font-medium tracking-[0.12em] uppercase">
                        {[0, 1].map((copy) => (
                            <div
                                key={copy}
                                className="flex shrink-0 items-center"
                            >
                                {tickerItems.map((item) => (
                                    <span
                                        key={item}
                                        className="flex items-center"
                                    >
                                        <span className="px-5">{item}</span>
                                        <span className="text-[7px] opacity-60">
                                            ◆
                                        </span>
                                    </span>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>

                {/* Watched contracts */}
                <section
                    aria-label="Watched contracts"
                    className="border-b border-(--line)"
                >
                    <div className="il-wrap flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-5">
                        <span className="font-mono text-[9.5px] tracking-[0.14em] text-(--quiet) uppercase">
                            Watches the APIs you build on
                        </span>
                        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                            <span className="font-display text-[20px] font-medium tracking-[-0.02em] text-(--muted)">
                                Stripe
                            </span>
                            <span className="font-mono text-[10px] text-(--line-strong)">
                                /
                            </span>
                            <span className="font-display text-[20px] font-medium tracking-[-0.02em] text-(--muted)">
                                Twilio
                            </span>
                            <span className="font-mono text-[10px] text-(--line-strong)">
                                /
                            </span>
                            <span className="font-display text-[20px] font-medium tracking-[-0.02em] text-(--muted)">
                                OpenAI
                            </span>
                            <span className="font-mono text-[9.5px] tracking-[0.04em] text-(--quiet) uppercase">
                                and any OpenAPI contract
                            </span>
                        </div>
                    </div>
                </section>

                {/* Problem */}
                <section id="problem" className="border-t border-(--line)">
                    <div className="il-wrap il-section">
                        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
                            <div>
                                <Kicker index="01">The problem</Kicker>
                                <h2 className="mt-5 text-[clamp(34px,4.2vw,56px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                    The API changed.
                                    <br />
                                    <span className="il-serif text-(--muted)">
                                        Where does that leave your code?
                                    </span>
                                </h2>
                                <p className="mt-5 max-w-[420px] text-[14px] leading-[1.75] text-(--muted)">
                                    Most teams find out about API drift
                                    through a changelog, a failing test, or a
                                    production incident. None of those tell you
                                    which parts of your code depend on the
                                    changed contract.
                                </p>
                            </div>
                            <div className="border-t border-(--line-strong)">
                                {problemRows.map((row) => (
                                    <div
                                        key={row.letter}
                                        className="grid grid-cols-[36px_1fr] gap-4 border-b border-(--line) py-5 sm:grid-cols-[52px_1fr] sm:gap-5"
                                    >
                                        <span className="il-serif text-[32px] leading-[0.85] text-(--accent-text) sm:text-[38px]">
                                            {row.letter}
                                        </span>
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                                                <h3 className="font-display text-[18px] leading-[1.2] font-medium tracking-[-0.025em] text-(--text)">
                                                    {row.title}
                                                </h3>
                                                <span
                                                    className={`font-mono text-[9px] tracking-[0.14em] uppercase ${row.tone}`}
                                                >
                                                    {row.tag}
                                                </span>
                                            </div>
                                            <p className="mt-1.5 text-[13.5px] leading-[1.65] text-(--muted)">
                                                {row.body}
                                            </p>
                                        </div>
                                    </div>
                                ))}
                                <div className="flex items-start gap-3 py-5 text-[13.5px] leading-[1.65] text-(--muted)">
                                    <ArrowRight
                                        size={16}
                                        className="mt-[3px] shrink-0 text-(--accent-text)"
                                    />
                                    <span>
                                        There is a difference between knowing
                                        an API changed and knowing{" "}
                                        <strong className="font-medium text-(--text)">
                                            what that change means for your
                                            application.
                                        </strong>
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Workflow */}
                <section id="how" className="border-t border-(--line)">
                    <div className="il-wrap il-section">
                        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end lg:gap-12">
                            <div>
                                <Kicker index="02">The workflow</Kicker>
                                <h2 className="mt-5 text-[clamp(34px,4.2vw,56px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                    From external change
                                    <br />
                                    <span className="il-serif text-(--muted)">
                                        to a repair you can review.
                                    </span>
                                </h2>
                            </div>
                            <p className="max-w-[340px] text-[14px] leading-[1.75] text-(--muted) lg:pb-1 lg:text-right">
                                One connected workflow. Every step leaves
                                evidence behind. Open a step to see what
                                actually happens.
                            </p>
                        </div>

                        <div className="mt-11 border-b border-(--line) sm:mt-12">
                            {steps.map((step, index) => {
                                const Icon = step.icon;
                                return (
                                    <button
                                        key={step.id}
                                        type="button"
                                        onClick={() => setActiveStep(step)}
                                        className="group relative grid w-full grid-cols-[36px_1fr] items-start gap-x-4 border-t border-(--line) py-6 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_72%,transparent)] focus-visible:bg-(--surface) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-inset focus-visible:outline-none sm:grid-cols-[56px_1fr_auto] sm:gap-x-6 sm:py-7"
                                    >
                                        <span className="pt-1 font-mono text-[11px] tracking-[0.08em] text-(--accent-text)">
                                            {step.number}
                                        </span>
                                        <span className="min-w-0 pr-12 sm:pr-0">
                                            <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
                                                <span className="font-display text-[clamp(24px,2.4vw,32px)] leading-none font-medium tracking-[-0.04em] text-(--text)">
                                                    {step.title}
                                                </span>
                                                <span className="font-mono text-[9px] tracking-[0.14em] text-(--accent-text) uppercase">
                                                    {step.eyebrow}
                                                </span>
                                            </span>
                                            <span className="mt-2.5 block max-w-[540px] text-[13.5px] leading-[1.65] text-(--muted)">
                                                {step.description}
                                            </span>
                                            <span className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                                                <span>
                                                    Output — {step.output}
                                                </span>
                                            </span>
                                        </span>
                                        <span className="absolute top-5 right-0 flex items-center gap-4 sm:static sm:col-start-3 sm:mt-0 sm:justify-end">
                                            <span className="hidden min-w-[150px] md:block">
                                                {visualForStep(index)}
                                            </span>
                                            <span className="grid h-9 w-9 shrink-0 place-items-center border border-(--line-strong) text-(--muted) transition-colors group-hover:border-(--accent) group-hover:bg-(--accent) group-hover:text-(--accent-ink) sm:h-10 sm:w-10">
                                                <Icon
                                                    size={16}
                                                    strokeWidth={1.6}
                                                />
                                            </span>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="mt-5 flex items-start gap-2.5 text-[13px] leading-[1.6] text-(--muted)">
                            <span className="font-mono text-(--accent-text)">
                                ↳
                            </span>
                            This is not a one-click “AI fix”. It is a traceable
                            process that keeps the evidence and the human
                            reviewer in the loop.
                        </div>
                    </div>
                </section>

                {/* Proof */}
                <section
                    id="proof"
                    className="il-invert border-y border-(--line-strong)"
                >
                    <div className="il-wrap il-section">
                        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end lg:gap-12">
                            <div>
                                <Kicker index="03">
                                    Show, don&apos;t tell
                                </Kicker>
                                <h2 className="mt-5 text-[clamp(34px,4.6vw,62px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                    One change.
                                    <br />
                                    <span className="il-serif text-(--accent-text)">
                                        Follow it all the way through.
                                    </span>
                                </h2>
                            </div>
                            <div className="inline-flex w-fit items-center gap-2.5 border border-(--line-strong) px-3.5 py-2.5 font-mono text-[9px] tracking-[0.1em] text-(--ok) uppercase">
                                <span className="h-[6px] w-[6px] bg-(--ok)" />
                                Recorded fixture run
                                <span className="text-(--quiet)">
                                    · Not live traffic
                                </span>
                            </div>
                        </div>

                        <div className="il-panel-shadow mt-11 border border-(--line-strong) bg-(--surface) sm:mt-12">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--line) px-4 py-3 font-mono text-[9px] tracking-[0.12em] text-(--quiet) uppercase sm:px-5">
                                <span className="text-(--text)">
                                    Change record{" "}
                                    <span className="text-(--accent-text)">
                                        /
                                    </span>{" "}
                                    01
                                </span>
                                <span>Stripe · requirements.errors</span>
                            </div>
                            <div
                                role="tablist"
                                aria-label="Change record"
                                className="grid grid-cols-4 border-b border-(--line)"
                            >
                                {proofTabs.map((tab, index) => {
                                    const selected = active === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            ref={(node) => {
                                                tabRefs.current[index] = node;
                                            }}
                                            id={`proof-tab-${tab.id}`}
                                            type="button"
                                            role="tab"
                                            aria-selected={selected}
                                            aria-controls={`proof-panel-${tab.id}`}
                                            tabIndex={selected ? 0 : -1}
                                            onClick={() => setActive(tab.id)}
                                            onKeyDown={(event) =>
                                                onTabKeyDown(event, index)
                                            }
                                            className={`relative flex flex-col items-start gap-1 border-r border-(--line) px-3 py-4 text-left font-mono text-[9.5px] tracking-[0.08em] uppercase transition-colors last:border-r-0 focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-inset focus-visible:outline-none sm:flex-row sm:items-center sm:gap-2.5 sm:px-5 sm:text-[10px] ${
                                                selected
                                                    ? "bg-(--text) text-(--bg)"
                                                    : "text-(--muted) hover:bg-(--surface2) hover:text-(--text)"
                                            }`}
                                        >
                                            <span
                                                className={
                                                    selected
                                                        ? "text-(--accent-text)"
                                                        : "text-(--quiet)"
                                                }
                                            >
                                                0{index + 1}
                                            </span>
                                            <span>{tab.label}</span>
                                            {selected && (
                                                <span
                                                    aria-hidden
                                                    className="absolute inset-x-0 bottom-0 h-[3px] bg-(--accent)"
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="p-4 sm:p-7">
                                {proofTabs.map((tab, index) => (
                                    <div
                                        key={tab.id}
                                        id={`proof-panel-${tab.id}`}
                                        role="tabpanel"
                                        aria-labelledby={`proof-tab-${tab.id}`}
                                        hidden={active !== tab.id}
                                        className="min-h-[200px] min-w-0 max-[760px]:min-h-0"
                                    >
                                        <div className="grid gap-6 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-8">
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[9px] tracking-[0.1em] text-(--quiet) uppercase">
                                                    <span>{tab.meta}</span>
                                                    <span>
                                                        Step 0{index + 1} of 04
                                                    </span>
                                                </div>
                                                <h3 className="mt-4 text-[clamp(23px,2.3vw,32px)] leading-[1.05] font-medium tracking-[-0.04em] text-(--text)">
                                                    {tab.title}
                                                </h3>
                                                <p className="mt-3 max-w-[420px] text-[13.5px] leading-[1.7] text-(--muted)">
                                                    {tab.body}
                                                </p>
                                            </div>
                                            <div className="min-w-0">
                                                <ProofArtifact id={tab.id} />
                                            </div>
                                        </div>
                                    </div>
                                ))}

                                <div className="mt-6 flex items-center justify-between gap-4 border-t border-(--line) pt-4 font-mono text-[9.5px] tracking-[0.08em] text-(--quiet) uppercase">
                                    <span>
                                        {activeIndex + 1} /{" "}
                                        {proofTabs.length}
                                    </span>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            disabled={activeIndex === 0}
                                            onClick={() => {
                                                if (activeIndex > 0)
                                                    setActive(
                                                        proofTabs[
                                                            activeIndex - 1
                                                        ].id,
                                                    );
                                            }}
                                            className="border border-(--line-strong) px-3.5 py-2 tracking-[0.08em] text-(--muted) uppercase transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35"
                                        >
                                            Previous
                                        </button>
                                        <button
                                            type="button"
                                            disabled={
                                                activeIndex ===
                                                proofTabs.length - 1
                                            }
                                            onClick={() => {
                                                if (
                                                    activeIndex <
                                                    proofTabs.length - 1
                                                )
                                                    setActive(
                                                        proofTabs[
                                                            activeIndex + 1
                                                        ].id,
                                                    );
                                            }}
                                            className="inline-flex items-center gap-1.5 border border-(--line-strong) px-3.5 py-2 tracking-[0.08em] text-(--muted) uppercase transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35"
                                        >
                                            Next step
                                            <ArrowRight size={13} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <p className="mx-auto mt-6 max-w-[560px] text-center text-[12.5px] leading-[1.7] text-(--quiet)">
                            A recorded example of the workflow. It demonstrates
                            the evidence Inifore can produce; it is not a claim
                            of live monitoring or a guarantee that every code
                            path is discovered.
                        </p>
                    </div>
                </section>

                {/* Why */}
                <section id="why">
                    <div className="il-wrap il-section">
                        <Kicker index="04">Why Inifore</Kicker>
                        <div className="mt-5 grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end lg:gap-12">
                            <h2 className="text-[clamp(34px,4.2vw,56px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                Detection is only
                                <br />
                                <span className="il-serif text-(--muted)">
                                    half the problem.
                                </span>
                            </h2>
                            <p className="max-w-[400px] text-[14px] leading-[1.75] text-(--muted) lg:justify-self-end lg:pb-1">
                                Knowing which line to change is the easy half.
                                The hard half is connection: impact, repair and
                                proof, all attached to one change record.
                            </p>
                        </div>

                        <div className="mt-11 sm:mt-12">
                            <div className="hidden grid-cols-[1fr_40px_1fr] items-center gap-4 border-b border-(--line-strong) pb-3 font-mono text-[9px] tracking-[0.14em] text-(--quiet) uppercase md:grid">
                                <span>Without the connection</span>
                                <span aria-hidden />
                                <span>With Inifore</span>
                            </div>
                            {comparison.map((row) => (
                                <div
                                    key={row.label}
                                    className="grid grid-cols-1 gap-2 border-b border-(--line) py-5 md:grid-cols-[1fr_40px_1fr] md:items-center md:gap-4"
                                >
                                    <p className="il-serif m-0 text-[clamp(20px,1.9vw,25px)] leading-[1.3] text-(--muted)">
                                        {row.q}
                                    </p>
                                    <span
                                        aria-hidden
                                        className="hidden text-center font-mono text-[14px] text-(--accent-text) md:block"
                                    >
                                        →
                                    </span>
                                    <p className="m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[15px] leading-[1.55] text-(--text)">
                                        <b className="font-mono text-[9.5px] font-medium tracking-[0.1em] text-(--ok) uppercase">
                                            {row.label}
                                        </b>
                                        <span>{row.answer}</span>
                                    </p>
                                </div>
                            ))}
                        </div>
                        <p className="mt-5 text-[13.5px] leading-[1.65] text-(--muted)">
                            Not another place to read API updates. A way to
                            understand what those updates mean for your code.
                        </p>
                    </div>
                </section>

                {/* Limits */}
                <section id="limits" className="border-t border-(--line)">
                    <div className="il-wrap il-section">
                        <div className="grid gap-10 lg:grid-cols-[0.82fr_1.18fr] lg:gap-16">
                            <div>
                                <Kicker index="05">
                                    Trust is earned
                                </Kicker>
                                <h2 className="mt-5 text-[clamp(34px,4.2vw,56px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                    Show the evidence.
                                    <br />
                                    <span className="il-serif text-(--muted)">
                                        Be clear about the limits.
                                    </span>
                                </h2>
                                <p className="mt-5 max-w-[340px] text-[14px] leading-[1.75] text-(--muted)">
                                    A repair only means something if it was
                                    checked independently of the thing that
                                    wrote it.
                                </p>
                            </div>
                            <div className="grid grid-cols-2 gap-x-10 max-[640px]:grid-cols-1">
                                {limits.map((item) => (
                                    <div
                                        key={item.number}
                                        className="border-t border-(--line) py-6"
                                    >
                                        <div className="flex items-center justify-between gap-4">
                                            <span className="font-mono text-[11px] tracking-[0.08em] text-(--accent-text)">
                                                {item.number}
                                            </span>
                                            <span
                                                aria-hidden
                                                className="h-[1px] w-8 bg-(--line-strong)"
                                            />
                                        </div>
                                        <p className="mt-3 text-[13.5px] leading-[1.65] text-(--muted)">
                                            <b className="mb-1.5 block font-display text-[17px] leading-[1.25] font-medium tracking-[-0.02em] text-(--text)">
                                                {item.title}
                                            </b>
                                            {item.body}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </section>

                {/* Pricing */}
                <section id="pricing" className="border-t border-(--line)">
                    <div className="il-wrap il-section">
                        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end lg:gap-12">
                            <div>
                                <Kicker index="06">Pricing</Kicker>
                                <h2 className="mt-5 text-[clamp(34px,4.2vw,56px)] leading-[0.98] font-medium tracking-[-0.05em]">
                                    Priced per repo.
                                    <br />
                                    <span className="il-serif text-(--muted)">
                                        Not per seat.
                                    </span>
                                </h2>
                            </div>
                            <p className="max-w-[340px] text-[14px] leading-[1.75] text-(--muted) lg:pb-1 lg:text-right">
                                Start free with one repository. Upgrade when
                                the fixes start landing.
                            </p>
                        </div>

                        <div className="mt-11 border-t border-(--line-strong) sm:mt-12">
                            <div className="hidden grid-cols-[1fr_1.5fr_auto] gap-6 py-3 font-mono text-[9px] tracking-[0.14em] text-(--quiet) uppercase sm:grid">
                                <span>Plan</span>
                                <span>Includes</span>
                                <span className="text-right">Rate</span>
                            </div>

                            <div className="grid grid-cols-1 gap-x-6 gap-y-2 border-t border-(--line) py-6 sm:grid-cols-[1fr_1.5fr_auto] sm:items-center">
                                <span className="font-display text-[26px] font-medium tracking-[-0.04em] text-(--text)">
                                    Free
                                </span>
                                <span className="text-[13.5px] leading-[1.6] text-(--muted)">
                                    1 repo · 2 proven fixes per month
                                </span>
                                <span className="font-display text-[34px] leading-none font-medium tracking-[-0.04em] text-(--text) sm:text-right">
                                    $0
                                </span>
                            </div>

                            <div className="grid grid-cols-1 gap-x-6 gap-y-2 border-t border-(--line) py-6 sm:grid-cols-[1fr_1.5fr_auto] sm:items-center">
                                <span className="flex flex-wrap items-center gap-2.5">
                                    <span className="font-display text-[26px] font-medium tracking-[-0.04em] text-(--text)">
                                        Pro
                                    </span>
                                    <span className="bg-(--accent) px-2 py-1 font-mono text-[8.5px] tracking-[0.1em] text-(--accent-ink) uppercase">
                                        Most popular
                                    </span>
                                </span>
                                <span className="text-[13.5px] leading-[1.6] text-(--muted)">
                                    Unlimited repos · BYOK · full audit trail
                                </span>
                                <span className="flex items-baseline gap-1.5 sm:justify-end">
                                    <span className="font-display text-[34px] leading-none font-medium tracking-[-0.04em] text-(--text)">
                                        $29
                                    </span>
                                    <span className="font-mono text-[9.5px] text-(--quiet) uppercase">
                                        /repo/mo
                                    </span>
                                </span>
                            </div>
                        </div>

                        <Link
                            to="/pricing"
                            className="mt-6 inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.12em] text-(--accent-text) uppercase transition-colors hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                        >
                            See full pricing <ArrowRight size={14} />
                        </Link>
                    </div>
                </section>

                {/* Final CTA */}
                <section id="start" className="border-t border-(--line)">
                    <div className="il-wrap il-section">
                        <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[9.5px] tracking-[0.14em] text-(--quiet) uppercase">
                            <span>07 / Start here</span>
                            <span>
                                Draft pull requests only · No merges · No
                                deploys
                            </span>
                        </div>
                        <h2 className="mt-8 text-[clamp(38px,7.4vw,106px)] leading-[0.92] font-semibold tracking-[-0.055em] sm:mt-10">
                            Your dependencies
                            <br />
                            <span className="il-serif font-[430] text-(--accent-text)">
                                will keep changing.
                            </span>
                        </h2>
                        <div className="mt-9 grid gap-8 border-t border-(--line-strong) pt-8 sm:mt-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-end lg:gap-12">
                            <p className="max-w-[540px] text-[15.5px] leading-[1.75] text-(--muted)">
                                Give your team a way to see what changed, where
                                it matters, and whether the repair holds up.
                            </p>
                            <div className="flex w-full flex-col gap-3 sm:flex-row lg:justify-end">
                                <a
                                    href={githubHref}
                                    className="il-btn-primary max-[520px]:w-full"
                                >
                                    Start with a repo
                                    <ArrowUpRight size={16} />
                                </a>
                                <Link
                                    to="/pricing"
                                    className="il-btn-secondary max-[520px]:w-full"
                                >
                                    See pricing
                                </Link>
                            </div>
                        </div>
                    </div>
                </section>
            </main>
            <Footer />

            {activeStep && (
                <div
                    role="presentation"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget)
                            setActiveStep(null);
                    }}
                    className="fixed inset-0 z-[100] grid place-items-center bg-[#0d0a08cc] p-4 backdrop-blur-[4px] sm:p-5"
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="il-modal-title"
                        tabIndex={-1}
                        ref={dialogRef}
                        className="il-pop-shadow relative w-[min(540px,100%)] animate-[il-modal-in_0.2s_var(--ease)] border border-(--line-strong) bg-(--surface) p-6 outline-none sm:p-8"
                    >
                        <div className="flex items-center justify-between gap-4 border-b border-(--line) pb-4">
                            <div className="flex items-center gap-2.5 font-mono text-[9.5px] tracking-[0.12em] text-(--accent-text) uppercase">
                                <span>{activeStep.number}</span>
                                <span className="text-(--line-strong)">
                                    /
                                </span>
                                <span>{activeStep.eyebrow}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setActiveStep(null)}
                                aria-label="Close explanation"
                                className="grid h-8 w-8 shrink-0 place-items-center border border-(--line-strong) text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                            >
                                <X size={15} />
                            </button>
                        </div>
                        <div className="mt-6 flex items-start gap-4">
                            <div className="grid h-11 w-11 shrink-0 place-items-center border border-(--line-strong) bg-(--bg) text-(--accent-text)">
                                {ActiveStepIcon && (
                                    <ActiveStepIcon
                                        size={20}
                                        strokeWidth={1.6}
                                    />
                                )}
                            </div>
                            <div>
                                <h2
                                    id="il-modal-title"
                                    className="text-[clamp(28px,4vw,36px)] leading-none font-medium tracking-[-0.045em]"
                                >
                                    {activeStep.title}
                                </h2>
                                <p className="mt-3 mb-0 text-[14px] leading-[1.7] text-(--muted)">
                                    {activeStep.description}
                                </p>
                            </div>
                        </div>
                        <p className="mt-4 text-[14px] leading-[1.7] text-(--muted)">
                            {activeStep.detail}
                        </p>
                        <div className="mt-5 flex flex-wrap items-center gap-3 border border-(--line-strong) bg-(--bg) px-4 py-3 font-mono text-[9.5px] tracking-[0.06em] text-(--quiet) uppercase">
                            <span>Output</span>
                            <b className="font-medium tracking-normal text-(--text) normal-case">
                                {activeStep.output}
                            </b>
                        </div>
                        <div className="mt-5 flex items-center justify-between gap-4 border-t border-(--line) pt-4 font-mono text-[9.5px] tracking-[0.1em] text-(--quiet) uppercase">
                            <span>Inifore workflow</span>
                            <button
                                type="button"
                                onClick={() => {
                                    const next =
                                        steps[
                                            (steps.findIndex(
                                                (s) => s.id === activeStep.id,
                                            ) +
                                                1) %
                                                steps.length
                                        ];
                                    setActiveStep(next);
                                }}
                                className="inline-flex items-center gap-1.5 border border-(--line-strong) px-3 py-2 tracking-[0.06em] text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                            >
                                Next step <ArrowRight size={13} />
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
