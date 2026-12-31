import {
    useEffect,
    useRef,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Globe } from "./components/globe";
import {
    ArrowUpRight,
    ArrowRight,
    X,
    Sun,
    Moon,
    ScanSearch,
    GitCompareArrows,
    Crosshair,
    Wrench,
    FlaskConical,
    ShieldCheck,
    ChevronRight,
} from "lucide-react";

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
        body: "src/webhook.mjs:16 reads requirements.errors. The field is bound to the exact source location.",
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





export default function App() {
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

    return (
        <div className={`inifore-landing ${theme}`}>
            <a
                href="#main"
                className="absolute top-2 left-[-999px] z-50 focus:left-3 focus:bg-(--surface) focus:p-2"
            >
                Skip to content
            </a>
            <header className="sticky top-0 z-40 mx-auto flex h-[72px] max-w-[1240px] items-center justify-between border-b border-(--line) bg-[color-mix(in_srgb,var(--bg)_80%,transparent)] px-[34px] backdrop-blur max-[640px]:h-[62px] max-[640px]:px-[17px]">
                <a
                    href="#top"
                    aria-label="Inifore home"
                    className="inline-flex items-center gap-2.5 text-[19px] font-extrabold tracking-[-0.07em]"
                >
                    <span className="grid h-[21px] w-[21px] -rotate-12 grid-cols-2 gap-[3px]">
                        <i className="block rounded-[1px] bg-(--cyan)" />
                        <i className="block rounded-[1px] bg-(--cyan) opacity-45" />
                        <i className="block rounded-[1px] bg-(--cyan) opacity-70" />
                        <i className="block rounded-[1px] bg-(--cyan)" />
                    </span>
                    <span>inifore</span>
                </a>
                <nav
                    aria-label="Main navigation"
                    className="flex gap-[29px] text-xs font-semibold text-(--muted) max-[640px]:hidden max-[900px]:gap-[15px]"
                >
                    <a href="#problem" className="hover:text-(--text)">
                        The problem
                    </a>
                    <a href="#how" className="hover:text-(--text)">
                        How it works
                    </a>
                    <a href="#proof" className="hover:text-(--text)">
                        A real example
                    </a>
                    <a href="#limits" className="hover:text-(--text)">
                        Trust
                    </a>
                </nav>
                <div className="flex items-center gap-[15px] max-[640px]:gap-2.25">
                    <button
                        onClick={() =>
                            setTheme(theme === "dark" ? "light" : "dark")
                        }
                        aria-label="Toggle colour theme"
                        aria-pressed={theme === "dark"}
                        className="grid h-8 w-8 place-items-center rounded-full border border-(--line) text-(--muted) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg)"
                    >
                        {theme === "dark" ? (
                            <Sun size={17} />
                        ) : (
                            <Moon size={17} />
                        )}
                    </button>
                    <a
                        href={githubHref}
                        className="inline-flex h-[35px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[13px] text-[11px] font-extrabold text-white transition-[transform,background,border-color] hover:-translate-y-0.5 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg)"
                    >
                        Sign in with GitHub <ArrowUpRight size={15} />
                    </a>
                </div>
            </header>

            <main id="main">
                <section
                    id="top"
                    className="mx-auto max-w-[1240px] px-[34px] pt-[94px] pb-[26px] max-[640px]:px-[18px] max-[640px]:pt-[65px] max-[640px]:pb-5"
                >
                    <div className="grid grid-cols-[0.93fr_1.07fr] items-center gap-[58px] max-[640px]:gap-[38px] max-[900px]:grid-cols-1 max-[900px]:gap-[45px]">
                        <div className="max-[900px]:max-w-[700px]">
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                <span className="inline-block h-[7px] w-[7px] rounded-full bg-(--teal) shadow-[0_0_0_4px_color-mix(in_srgb,var(--teal)_13%,transparent)]" />
                                DEPENDABOT FOR APIS — IT PROVES THE FIX FIRST
                            </div>
                            <h1 className="mt-[25px] mb-[22px] text-[clamp(43px,5vw,66px)] leading-[1.07] font-bold tracking-[-0.065em] max-[640px]:text-[43px]">
                                API changes land.
                                <br />
                                <em>Your code adapts. Automatically.</em>
                            </h1>
                            <p className="max-w-[500px] text-[15px] leading-[1.85] text-(--muted) max-[640px]:text-[13px]">
                                inifore detects breaking changes across your
                                third-party APIs, generates the fix, proves it
                                against your tests, and opens a PR. You review.
                                That's it.
                            </p>
                            <div className="mt-[31px] flex items-center gap-[25px] max-[640px]:flex-col max-[640px]:items-start max-[640px]:gap-[17px]">
                                <a
                                    href={githubHref}
                                    className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[18px] text-xs font-extrabold text-white transition-[transform,background,border-color] hover:-translate-y-0.5 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg)"
                                >
                                    Connect a repository{" "}
                                    <ArrowUpRight size={17} />
                                </a>
                                <a
                                    href="#proof"
                                    className="flex items-center gap-2 text-xs font-bold text-(--text) transition-colors hover:text-(--cyan)"
                                >
                                    See an actual change{" "}
                                    <ArrowRight size={16} />
                                </a>
                            </div>
                            <div className="mt-[52px] flex items-center gap-2.5 font-mono text-[10px] text-(--quiet) max-[640px]:mt-[32px]">
                                <span className="h-px w-[27px] bg-(--quiet)" />{" "}
                                Built for the dependencies you don't control.
                            </div>
                        </div>

                        <div
                            aria-label="Illustration of a provider contract change being traced to source code"
                            className="relative border border-(--line) bg-[linear-gradient(145deg,var(--surface),color-mix(in_srgb,var(--surface)_82%,#162c4a))] p-[20px_22px_18px] shadow-[0_25px_70px:#0002] max-[640px]:p-[15px_12px] max-[900px]:max-w-[650px]"
                        >
                            <div className="flex justify-between font-mono text-[9px] tracking-[0.08em] text-(--quiet)">
                                <span>CHANGE PROPAGATION</span>
                                <span>RECORDED EXAMPLE / 001</span>
                            </div>
                            <div className="py-[25px] pb-[17px]">
                                <div className="relative border border-(--line) bg-(--bg) p-[14px_15px] transition-[border-color,transform] hover:translate-x-1 hover:border-(--cyan)">
                                    <div className="flex items-center gap-2 font-mono text-[9px] tracking-[0.08em] text-(--quiet)">
                                        <span className="inline-grid h-[17px] w-[17px] place-items-center border border-(--line) text-[10px] text-(--cyan)">
                                            S
                                        </span>{" "}
                                        PROVIDER CONTRACT
                                    </div>
                                    <div className="mt-[7px] text-[16px] font-medium text-(--text) max-[640px]:text-[12px]">
                                        requirements.<b>errors</b>
                                    </div>
                                    <div className="text-[13px] text-(--muted)">
                                        Stripe · API schema
                                    </div>
                                    <div className="font-mono text-[9px] text-(--teal) max-[640px]:text-[7px]">
                                        FIELD CHANGED
                                    </div>
                                </div>
                                <div>
                                    <span />
                                    <span>CHANGE DETECTED</span>
                                </div>
                                <div className="relative border border-(--line) bg-(--bg) p-[14px_15px] transition-[border-color,transform] hover:translate-x-1 hover:border-(--cyan)">
                                    <div className="flex items-center gap-2 font-mono text-[9px] tracking-[0.08em] text-(--quiet)">
                                        <span className="inline-grid h-[17px] w-[17px] place-items-center border border-(--line) text-[10px] text-(--cyan)">
                                            ⌘
                                        </span>{" "}
                                        YOUR REPOSITORY
                                    </div>
                                    <div className="mt-[7px] text-[16px] font-medium text-(--text) max-[640px]:text-[12px]">
                                        webhook.mjs
                                        <span className="text-(--cyan)">
                                            :16
                                        </span>
                                    </div>
                                    <div className="text-[13px] text-(--muted)">
                                        account.requirements.errors
                                    </div>
                                    <div className="font-mono text-[9px] text-(--teal) max-[640px]:text-[7px]">
                                        USAGE MATCHED
                                    </div>
                                </div>
                                <div>
                                    <span />
                                    <span>IMPACT TRACED</span>
                                </div>
                                <div className="relative border border-(--line) bg-(--bg) p-[14px_15px] transition-[border-color,transform] hover:translate-x-1 hover:border-(--cyan)">
                                    <div className="flex items-center gap-2 font-mono text-[9px] tracking-[0.08em] text-(--quiet)">
                                        <span className="inline-grid h-[17px] w-[17px] place-items-center border border-(--line) text-[10px] text-(--cyan)">
                                            ✓
                                        </span>{" "}
                                        VERIFICATION
                                    </div>
                                    <div className="mt-[7px] text-[16px] font-medium text-(--text) max-[640px]:text-[12px]">
                                        Repair <b>proven</b>
                                    </div>
                                    <div className="text-[13px] text-(--muted)">
                                        3 checks · draft PR #5
                                    </div>
                                    <div className="font-mono text-[9px] text-(--teal) max-[640px]:text-[7px]">
                                        READY FOR REVIEW
                                    </div>
                                </div>
                            </div>
                            <div className="flex justify-between font-mono text-[9px] leading-[1.8] tracking-[0.08em] text-(--quiet)">
                                <span>
                                    THE POINT ISN'T JUST TO DETECT A CHANGE.
                                </span>
                                <b>IT'S TO KNOW WHAT IT BREAKS.</b>
                            </div>
                        </div>
                    </div>
                    <div className="max-[640px]:mt-[42px] max-[640px]:flex max-[640px]:items-center max-[640px]:gap-[7px] max-[640px]:text-[7px]">
                        <span>FROM PROVIDER CONTRACT</span>
                        <span className="h-px w-[27px] bg-(--quiet)" />
                        <span>TO YOUR SOURCE CODE</span>
                        <span className="h-px w-[27px] bg-(--quiet)" />
                        <span>TO A VERIFIED REPAIR</span>
                    </div>
                </section>

                <section
                    id="problem"
                    className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]"
                >
                    <div className="grid grid-cols-1 gap-[65px] max-[900px]:grid-cols-1 max-[900px]:gap-[35px]">
                        <div>
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                01 / THE PROBLEM
                            </div>
                            <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                                The API changed.
                                <br />
                                <span>Where does that leave your code?</span>
                            </h2>
                            <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                                Most teams find out about API drift through a
                                changelog, a failing test, or a production
                                incident. None of those automatically tells you
                                which parts of your code depend on the changed
                                contract.
                            </p>
                        </div>
                        <div className="border-t border-(--line)">
                            <div className="grid grid-cols-[36px_1fr_20px] items-start gap-[13px] border-b border-(--line) py-[21px]">
                                <span className="pt-[3px] font-mono text-[11px] text-(--cyan)">
                                    A
                                </span>
                                <div>
                                    <h3 className="mb-[6px] text-[14px]">
                                        A provider ships a change.
                                    </h3>
                                    <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                        A field is renamed, removed, retyped, or
                                        its meaning changes.
                                    </p>
                                </div>
                                <span className="text-right">↗</span>
                            </div>
                            <div className="grid grid-cols-[36px_1fr_20px] items-start gap-[13px] border-b border-(--line) py-[21px]">
                                <span className="pt-[3px] font-mono text-[11px] text-(--cyan)">
                                    B
                                </span>
                                <div>
                                    <h3 className="mb-[6px] text-[14px]">
                                        Your code keeps doing what it did
                                        yesterday.
                                    </h3>
                                    <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                        Your integration may still compile. The
                                        dependency changed; your assumptions did
                                        not.
                                    </p>
                                </div>
                                <span className="text-right">···</span>
                            </div>
                            <div className="grid grid-cols-[36px_1fr_20px] items-start gap-[13px] border-b border-(--line) py-[21px]">
                                <span className="pt-[3px] font-mono text-[11px] text-(--cyan)">
                                    C
                                </span>
                                <div>
                                    <h3 className="mb-[6px] text-[14px]">
                                        Someone has to connect the dots.
                                    </h3>
                                    <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                        Find the affected usage, understand the
                                        behavioural impact, make a repair, and
                                        prove it works.
                                    </p>
                                </div>
                                <span className="text-right">?</span>
                            </div>
                        </div>
                    </div>
                    <div className="max-[640px]:flex max-[640px]:flex-col max-[640px]:gap-2">
                        <span>THE GAP</span>
                        <p>
                            There is a difference between knowing an API changed
                            and knowing{" "}
                            <strong>
                                what that change means for your application.
                            </strong>
                        </p>
                    </div>
                </section>

                <section
                    id="how"
                    className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]"
                >
                    <div className="mb-[35px] flex items-end justify-between max-[900px]:flex-col max-[900px]:items-start max-[900px]:gap-[25px]">
                        <div>
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                02 / THE WORKFLOW
                            </div>
                            <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                                From external change
                                <br />
                                to a repair you can review.
                            </h2>
                        </div>
                        <p className="mb-[5px] max-w-[460px] text-[13px] leading-[1.85] text-(--muted) max-[900px]:max-w-[520px]">
                            One connected workflow. Every step leaves evidence
                            behind. Select a step to see what actually happens.
                        </p>
                    </div>

                    <div className="grid grid-cols-12 gap-3">
                        {steps.map((step, index) => {
                            const Icon = step.icon;

                            const spanClass = [
                                "col-span-6 min-h-[280px]", // 1: wide
                                "col-span-3 min-h-[280px]", // 2: compact
                                "col-span-3 min-h-[280px]", // 3: compact
                                "col-span-3 min-h-[280px]", // 4: compact
                                "col-span-3 min-h-[280px]", // 5: compact
                                "col-span-6 min-h-[280px]", // 6: wide
                            ][index];

                            return (
                                <button
                                    key={step.id}
                                    onClick={() => setActiveStep(step)}
                                    className={`group relative overflow-hidden border border-(--line) bg-(--surface) p-5 text-left transition-[transform,border-color,background] hover:-translate-y-1 hover:border-(--cyan) hover:bg-(--surface2) max-[640px]:col-span-12 max-[640px]:min-h-[215px] ${spanClass}`}
                                >
                                    {/* Header */}
                                    <div className="flex items-center justify-between font-mono text-[9px] tracking-[0.07em] text-(--quiet)">
                                        <span>
                                            {step.number} / {step.eyebrow}
                                        </span>

                                        <ArrowUpRight
                                            size={17}
                                            className="text-(--quiet) transition-transform group-hover:translate-x-[3px] group-hover:-translate-y-[3px] group-hover:text-(--cyan)"
                                        />
                                    </div>

                                    {/* Icon */}
                                    <div className="mt-5">
                                        <Icon size={22} strokeWidth={1.65} />
                                    </div>

                                    {/* Content */}
                                    <h3 className="mt-4 text-[16px]">
                                        {step.title}
                                    </h3>

                                    <p className="mt-2 max-w-[420px] text-[13px] leading-relaxed text-(--muted)">
                                        {step.description}
                                    </p>

                                    {/* Visual: Step 1 */}
                                    {index === 0 && (
                                        <div className="mt-6 flex items-center gap-2">
                                            {Array.from({ length: 8 }).map(
                                                (_, i) => (
                                                    <span
                                                        key={i}
                                                        className="h-2 w-2 rounded-full border border-(--cyan)"
                                                        style={{
                                                            opacity:
                                                                1 - i * 0.09,
                                                        }}
                                                    />
                                                ),
                                            )}
                                        </div>
                                    )}

                                    {/* Visual: Step 2 */}
                                    {index === 1 && (
                                        <div className="mt-6 space-y-2 font-mono text-[10px]">
                                            <div className="text-(--quiet)">
                                                - old field
                                            </div>
                                            <div className="text-(--cyan)">
                                                + new contract
                                            </div>
                                            <div className="text-(--muted)">
                                                ~ changed type
                                            </div>
                                        </div>
                                    )}

                                    {/* Visual: Step 3 */}
                                    {index === 2 && (
                                        <div className="mt-6 font-mono text-[10px] text-(--muted)">
                                            <span className="text-(--quiet)">
                                                src/
                                            </span>
                                            webhook.mjs
                                            <b className="text-(--cyan)">
                                                {" "}
                                                :16
                                            </b>
                                        </div>
                                    )}

                                    {/* Visual: Step 4 */}
                                    {index === 3 && (
                                        <div className="mt-6 space-y-2 font-mono text-[10px]">
                                            <div className="text-(--muted)">
                                                − old condition
                                            </div>
                                            <div className="text-(--cyan)">
                                                + corrected logic
                                            </div>
                                        </div>
                                    )}

                                    {/* Visual: Step 5 */}
                                    {index === 4 && (
                                        <div className="mt-6 flex items-center gap-3 font-mono text-[10px]">
                                            <b className="text-(--cyan)">
                                                ✓ ✓ ✓
                                            </b>
                                            <span className="text-(--quiet)">
                                                3 / 3 gates
                                            </span>
                                        </div>
                                    )}

                                    {/* Visual: Step 6 */}
                                    {index === 5 && (
                                        <div className="mt-6 flex items-center gap-3 font-mono text-[10px]">
                                            <span className="border border-(--cyan) px-2 py-1 text-(--cyan)">
                                                PR
                                            </span>
                                            <span className="text-(--muted)">
                                                Draft · human review
                                            </span>
                                        </div>
                                    )}

                                    {/* Footer */}
                                    <div className="absolute bottom-5 left-5 right-5 flex items-center justify-between font-mono text-[9px] tracking-[0.07em] text-(--quiet)">
                                        <span>EXPLORE STEP</span>
                                        <ChevronRight
                                            size={15}
                                            className="transition-transform group-hover:translate-x-1 group-hover:text-(--cyan)"
                                        />
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    <div className="mt-[18px] flex items-start gap-2 text-[13px] text-(--muted)">
                        <span className="text-(--cyan)">↳</span> This is not a
                        one-click “AI fix”. It is a traceable process that keeps
                        the evidence and the human reviewer in the loop.
                    </div>
                </section>

                <section
                    id="proof"
                    className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]"
                >
                    <div className="mb-[35px] flex items-end justify-between max-[640px]:flex-col max-[640px]:items-start max-[640px]:gap-3">
                        <div>
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                03 / SHOW, DON'T TELL
                            </div>
                            <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                                One change.
                                <br />
                                <span>Follow it all the way through.</span>
                            </h2>
                        </div>
                        <div className="font-mono text-[9px] leading-[2] tracking-[0.06em] text-(--teal)">
                            <span className="mr-2.25 inline-block h-[7px] w-[7px] rounded-full bg-(--teal) shadow-[0_0_0_4px_color-mix(in_srgb,var(--teal)_13%,transparent)]" />
                            RECORDED FIXTURE RUN
                            <br />
                            <small className="text-[9px] text-(--quiet)">
                                Controlled example · not live production traffic
                            </small>
                        </div>
                    </div>
                    <div className="grid grid-cols-[220px_1fr] border border-(--line) bg-(--surface) max-[640px]:grid-cols-1">
                        <div className="flex flex-col border-r border-(--line) py-5 max-[640px]:border-r-0 max-[640px]:border-b max-[640px]:border-b-(--line)">
                            <div className="px-[18px] pb-[15px] font-mono text-[9px] tracking-[0.1em] text-(--quiet)">
                                CHANGE RECORD{" "}
                                <span className="float-right">01</span>
                            </div>
                            <div
                                role="tablist"
                                aria-label="Change record"
                                className="flex flex-col"
                            >
                                {proofTabs.map((tab, index) => (
                                    <button
                                        key={tab.id}
                                        ref={(node) => {
                                            tabRefs.current[index] = node;
                                        }}
                                        id={`proof-tab-${tab.id}`}
                                        type="button"
                                        role="tab"
                                        aria-selected={active === tab.id}
                                        aria-controls={`proof-panel-${tab.id}`}
                                        tabIndex={active === tab.id ? 0 : -1}
                                        onClick={() => setActive(tab.id)}
                                        onKeyDown={(event) =>
                                            onTabKeyDown(event, index)
                                        }
                                        className="flex items-center gap-2.5 border-l-2 border-transparent bg-transparent px-4 py-[13px] text-left font-mono text-[10px] text-(--muted) transition-colors hover:bg-(--surface2) hover:text-(--text) aria-selected:border-(--cyan) aria-selected:bg-(--surface2) aria-selected:text-(--cyan) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg)"
                                    >
                                        <span className="font-mono text-[10px]">
                                            0{index + 1}
                                        </span>
                                        <span>{tab.label}</span>
                                        <ChevronRight size={15} />
                                    </button>
                                ))}
                            </div>
                            <div className="flex items-center gap-2 px-4 py-[13px] font-mono text-[10px] text-(--quiet)">
                                <span className="inline-block h-[7px] w-[7px] rounded-full bg-(--teal)" />{" "}
                                FIXTURE / STRIPE
                            </div>
                        </div>
                        <div className="min-w-0 p-[22px]">
                            {proofTabs.map((tab, index) => (
                                <div
                                    key={tab.id}
                                    id={`proof-panel-${tab.id}`}
                                    role="tabpanel"
                                    aria-labelledby={`proof-tab-${tab.id}`}
                                    hidden={active !== tab.id}
                                    className="min-w-0"
                                >
                                    <div className="flex justify-between font-mono text-[9px] tracking-[0.08em] text-(--quiet)">
                                        <span>{tab.meta}</span>
                                        <span>STEP 0{index + 1} OF 04</span>
                                    </div>
                                    <h3 className="mt-[14px] text-[20px]">
                                        {tab.title}
                                    </h3>
                                    <p className="mt-[8px] text-[14px] leading-[1.7] text-(--muted)">
                                        {tab.body}
                                    </p>
                                    {tab.id === "change" && (
                                        <div className="mt-[18px] flex flex-wrap items-center gap-3 border border-(--line) bg-(--bg) p-[14px_16px] font-mono text-[10px] text-(--muted)">
                                            <span>FIELD</span>
                                            <code className="text-(--text)">
                                                200.data.object.requirements.errors
                                            </code>
                                            <span className="text-(--teal)">
                                                BREAKING CHANGE
                                            </span>
                                        </div>
                                    )}
                                    {tab.id === "impact" && (
                                        <div className="mt-[18px] border border-(--line) bg-(--bg) p-[14px_16px] font-mono text-[11px] text-(--muted)">
                                            <div className="flex justify-between text-[9px] tracking-[0.08em] text-(--quiet)">
                                                <span>src/webhook.mjs</span>
                                                <span>LINE 16</span>
                                            </div>
                                            <code className="mt-[8px] block text-(--text)">
                                                <i>status:</i>{" "}
                                                (account.requirements?.errors ??
                                                []).length &gt; 0
                                            </code>
                                            <b className="mt-[8px] block text-(--cyan)">
                                                ↑ MATCHED FIELD:
                                                requirements.errors
                                            </b>
                                        </div>
                                    )}
                                    {tab.id === "repair" && (
                                        <div className="mt-[18px] border border-(--line) bg-(--bg) p-[14px_16px] font-mono text-[11px] text-(--muted)">
                                            <div className="flex justify-between text-[9px] tracking-[0.08em] text-(--quiet)">
                                                <span>PATCH SUMMARY</span>
                                                <span>2 FILES CHANGED</span>
                                            </div>
                                            <code className="mt-[8px] block text-(--text)">
                                                <i>+</i> currently_due /
                                                past_due checks
                                            </code>
                                            <code className="mt-[4px] block text-(--text)">
                                                <i>+</i> regression test for
                                                eventually_due
                                            </code>
                                        </div>
                                    )}
                                    {tab.id === "proof" && (
                                        <div className="mt-[18px] border border-(--line) bg-(--bg) p-[14px_16px] font-mono text-[11px] text-(--muted)">
                                            <div className="flex items-center gap-2 py-[6px]">
                                                <b className="text-(--cyan)">
                                                    ✓
                                                </b>
                                                <span>Red gate</span>
                                                <strong>PASS</strong>
                                            </div>
                                            <div className="flex items-center gap-2 py-[6px]">
                                                <b className="text-(--cyan)">
                                                    ✓
                                                </b>
                                                <span>Green gate</span>
                                                <strong>PASS</strong>
                                            </div>
                                            <div className="flex items-center gap-2 py-[6px]">
                                                <b className="text-(--cyan)">
                                                    ✓
                                                </b>
                                                <span>Conformance gate</span>
                                                <strong>PASS</strong>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            ))}
                            <div className="mt-[18px] flex items-center justify-between border-t border-(--line) pt-[14px] font-mono text-[10px] text-(--quiet)">
                                <span>{activeIndex + 1} / 4</span>
                                <div className="flex gap-2">
                                    <button
                                        disabled={activeIndex === 0}
                                        onClick={() => {
                                            if (activeIndex > 0)
                                                setActive(
                                                    proofTabs[activeIndex - 1]
                                                        .id,
                                                );
                                        }}
                                        className="border border-(--line) px-3 py-[6px] text-(--muted) disabled:opacity-40"
                                    >
                                        Previous
                                    </button>
                                    <button
                                        disabled={
                                            activeIndex === proofTabs.length - 1
                                        }
                                        onClick={() => {
                                            if (
                                                activeIndex <
                                                proofTabs.length - 1
                                            )
                                                setActive(
                                                    proofTabs[activeIndex + 1]
                                                        .id,
                                                );
                                        }}
                                        className="flex items-center gap-1 border border-(--line) px-3 py-[6px] text-(--muted) disabled:opacity-40"
                                    >
                                        Next step <ArrowRight size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                    <p className="mx-auto mt-[18px] max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                        A recorded example of the workflow. It demonstrates the
                        evidence Inifore can produce; it is not a claim of live
                        monitoring or a guarantee that every code path is
                        discovered.
                    </p>
                </section>

                <section className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]">
                    <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                        04 / WHY INIFORE
                    </div>
                    <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                        Detection is only
                        <br />
                        half the problem.
                    </h2>
                    <div className="mt-[37px] grid grid-cols-[1fr_55px_1fr] items-center gap-[22px] max-[640px]:grid-cols-1">
                        <div className="min-h-[260px] border border-(--line) bg-(--surface) p-6">
                            <div className="font-mono text-[9px] tracking-[0.1em] text-(--quiet)">
                                WITHOUT THE CONNECTION
                            </div>
                            <p className="m-0 border-b border-(--line) py-3 text-[13px] text-(--muted) last:border-0">
                                “The provider changed something.”
                            </p>
                            <p className="m-0 border-b border-(--line) py-3 text-[13px] text-(--muted) last:border-0">
                                “Does our code use it?”
                            </p>
                            <p className="m-0 border-b border-(--line) py-3 text-[13px] text-(--muted) last:border-0">
                                “Where do we need to fix it?”
                            </p>
                            <p className="m-0 border-b border-(--line) py-3 text-[13px] text-(--muted) last:border-0">
                                “How do we know the fix is safe?”
                            </p>
                        </div>
                        <div className="grid place-items-center text-[24px] text-(--cyan) max-[640px]:rotate-90">
                            →
                        </div>
                        <div className="min-h-[260px] border-[color-mix(in_srgb,var(--teal)_35%,var(--line))] bg-[color-mix(in_srgb,var(--teal)_4%,var(--surface))] p-6">
                            <div className="font-mono text-[9px] tracking-[0.1em] text-(--quiet)">
                                WITH INIFORE
                            </div>
                            <p className="m-0 border-b border-(--line) py-[10px] text-[12px] text-(--muted) last:border-0">
                                <b className="mr-1.5 text-(--teal)">Change</b>:
                                the contract difference is recorded.
                            </p>
                            <p className="m-0 border-b border-(--line) py-[10px] text-[12px] text-(--muted) last:border-0">
                                <b className="mr-1.5 text-(--teal)">Impact</b>:
                                matching source usage is identified.
                            </p>
                            <p className="m-0 border-b border-(--line) py-[10px] text-[12px] text-(--muted) last:border-0">
                                <b className="mr-1.5 text-(--teal)">Repair</b>:
                                a focused patch is prepared.
                            </p>
                            <p className="m-0 border-b border-(--line) py-[10px] text-[12px] text-(--muted) last:border-0">
                                <b className="mr-1.5 text-(--teal)">Proof</b>:
                                verification results travel with the change.
                            </p>
                        </div>
                    </div>
                    <div className="mt-[18px] text-[13px] text-(--muted)">
                        Not another place to read API updates. A way to
                        understand what those updates mean for your code.
                    </div>
                </section>

                <section
                    id="vs"
                    className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]"
                >
                    <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                        04.5 / VS THE REST
                    </div>
                    <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                        Not another changelog reader.
                    </h2>
                    <p className="max-w-[500px] text-[13px] leading-[1.85] text-(--muted) max-[640px]:text-[13px]">
                        Most tools tell you an API changed. inifore proves the fix
                        before it reaches your codebase — and prices per repo, not
                        per seat or per API call.
                    </p>
                    <div className="mt-[40px] overflow-x-auto border border-(--line) bg-(--surface)">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-(--line)">
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--quiet)"></th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--quiet)"></th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--text)">Detects API drift</th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--text)">Generates the fix</th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--text)">Proves it before PR</th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--text)">Per-repo pricing</th>
                                    <th className="px-6 py-4 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-(--text)">Free tier</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">inifore</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">$29/repo</td>
                                    <td className="px-6 py-4 text-(--text)">✓</td>
                                    <td className="px-6 py-4 text-(--text)">✓</td>
                                    <td className="px-6 py-4 text-(--text)">✓ red/green/conformance gates</td>
                                    <td className="px-6 py-4 text-(--text)">✓</td>
                                    <td className="px-6 py-4 text-(--text)">✓ 1 repo, 2 PRs/mo</td>
                                </tr>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Dependabot</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Free</td>
                                    <td className="px-6 py-4 text-(--text)">✓ your deps only</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">— no proof gate</td>
                                    <td className="px-6 py-4 text-(--muted)">— per-org</td>
                                    <td className="px-6 py-4 text-(--muted)">✓</td>
                                </tr>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Oasdiff</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Free</td>
                                    <td className="px-6 py-4 text-(--text)">✓ OpenAPI only</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">✓</td>
                                </tr>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Useoptic</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Paid</td>
                                    <td className="px-6 py-4 text-(--text)">✓ traffic-based</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">Limited</td>
                                </tr>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Pactflow</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Paid</td>
                                    <td className="px-6 py-4 text-(--text)">✓ contracts</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">Trial</td>
                                </tr>
                                <tr className="border-b border-(--line)">
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Postman / Treblle / Smartbear / Bump.sh / Speakeasy / Breakwatch / Mend</td>
                                    <td className="px-6 py-4 font-mono text-[10px] text-(--muted)">Paid</td>
                                    <td className="px-6 py-4 text-(--text)">Partial</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">—</td>
                                    <td className="px-6 py-4 text-(--muted)">Per-seat / per-call</td>
                                    <td className="px-6 py-4 text-(--muted)">Trial / none</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <div className="mt-[24px] text-[13px] text-(--muted)">
                        The difference: inifore watches third-party API contracts
                        (Stripe, Twilio, OpenAI), finds where your code calls them,
                        writes the fix, proves it with deterministic gates, and opens
                        a PR you review. Nothing else does all four.
                    </div>
                </section>

                <section
                    id="limits"
                    className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] py-[112px] max-[640px]:px-[18px] max-[640px]:py-[75px]"
                >
                    <div className="grid grid-cols-1 gap-[70px] max-[900px]:grid-cols-1 max-[900px]:gap-[35px]">
                        <div>
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                05 / TRUST IS EARNED
                            </div>
                            <h2 className="mt-[22px] mb-[17px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                                Show the evidence.
                                <br />
                                <span>Be clear about the limits.</span>
                            </h2>
                        </div>
                        <div className="border-t border-(--line)">
                            <div className="grid grid-cols-[28px_1fr] gap-3 border-b border-(--line) py-[15px]">
                                <span className="font-mono text-[10px] text-(--cyan)">
                                    01
                                </span>
                                <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                    <b className="text-(--text)">
                                        The agent does not grade its own work.
                                    </b>{" "}
                                    Detection, matching and verification gates
                                    are separate from the repair agent.
                                </p>
                            </div>
                            <div className="grid grid-cols-[28px_1fr] gap-3 border-b border-(--line) py-[15px]">
                                <span className="font-mono text-[10px] text-(--cyan)">
                                    02
                                </span>
                                <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                    <b className="text-(--text)">
                                        Any failed gate means unproven.
                                    </b>{" "}
                                    No silent delivery, no automatic merge, no
                                    pretending a partial result passed.
                                </p>
                            </div>
                            <div className="grid grid-cols-[28px_1fr] gap-3 border-b border-(--line) py-[15px]">
                                <span className="font-mono text-[10px] text-(--cyan)">
                                    03
                                </span>
                                <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                    <b className="text-(--text)">
                                        Static discovery can miss dynamic or
                                        indirect data flow.
                                    </b>{" "}
                                    Tests and conformance checks do not prove
                                    live production behaviour.
                                </p>
                            </div>
                            <div className="grid grid-cols-[28px_1fr] gap-3 border-b border-(--line) py-[15px]">
                                <span className="font-mono text-[10px] text-(--cyan)">
                                    04
                                </span>
                                <p className="m-0 text-[11px] leading-[1.8] text-(--muted)">
                                    <b className="text-(--text)">
                                        Humans keep the final say.
                                    </b>{" "}
                                    Inifore prepares a draft pull request. Your
                                    team decides whether to merge it.
                                </p>
                            </div>
                        </div>
                    </div>
                </section>

                <section
                    id="start"
                    className="relative mx-auto mt-[25px] mb-[100px] max-w-[1172px] overflow-hidden border border-(--line) bg-[radial-gradient(ellipse_at_75%_50%,color-mix(in_srgb,var(--cyan)_10%,transparent),transparent_48%),var(--surface)] max-[900px]:mx-6 max-[640px]:m-[20px_18px_65px]"
                >
                    {/* Ambient glow */}
                    <div className="pointer-events-none absolute top-1/2 right-[8%] h-[480px] w-[480px] -translate-y-1/2 rounded-full bg-(--cyan) opacity-[0.035] blur-[100px]" />

                    <div className="relative grid min-h-[490px] grid-cols-[0.95fr_1.05fr] items-center max-[760px]:grid-cols-1">
                        {/* Left: CTA content */}
                        <div className="relative z-10 py-[75px] pl-[55px] pr-0 max-[900px]:pl-[30px] max-[760px]:px-6 max-[760px]:pt-[55px] max-[760px]:pb-0">
                            <div className="flex items-center gap-2.5 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                                <span className="h-[6px] w-[6px] rounded-full bg-(--cyan)" />
                                MAKE API DRIFT VISIBLE
                            </div>

                            <h2 className="mt-[24px] mb-[17px] max-w-[490px] text-[clamp(39px,5vw,59px)] leading-[1.06] tracking-[-0.065em]">
                                Your dependencies
                                <br />
                                will keep changing.
                            </h2>

                            <p className="mb-[27px] max-w-[390px] text-[13px] leading-[1.85] text-(--muted)">
                                Give your team a way to see what changed, where
                                it matters, and whether the repair holds up.
                            </p>

                            <a
                                href={githubHref}
                                className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[18px] text-xs font-extrabold text-white transition-[transform,background,border-color] hover:-translate-y-0.5 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg)"
                            >
                                Start with a repo
                                <ArrowUpRight size={17} />
                            </a>

                            <div className="mt-[20px] font-mono text-[9px] text-(--quiet)">
                                Draft pull requests only. No merges. No deploys.
                            </div>
                        </div>

                        {/* Right: dependency network globe — self-contained SVG, no paid component */}
                        <div className="relative flex h-[490px] items-center justify-center overflow-hidden px-5 max-[760px]:h-[340px] max-[760px]:mt-[-10px] max-[760px]:px-2">
                            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,color-mix(in_srgb,var(--cyan)_9%,transparent),transparent_65%)]" />
                            <div className="relative h-full w-full max-w-[490px]">
                                <Globe />
                            </div>
                            <div className="pointer-events-none absolute inset-y-0 left-0 w-[12%] bg-gradient-to-r from-(--surface) to-transparent" />
                        </div>
                    </div>
                </section>
            </main>
            <footer className="mx-auto flex max-w-[1240px] items-center justify-between border-t border-(--line) px-[34px] pt-[23px] pb-[30px] text-[10px] text-(--quiet) max-[640px]:flex-col max-[640px]:items-start max-[640px]:gap-3 max-[640px]:px-[18px] max-[640px]:py-5">
                <a
                    href="#top"
                    className="inline-flex items-center gap-2.5 text-[15px] font-extrabold tracking-[-0.07em] text-(--text)"
                >
                    <span className="grid h-[16px] w-[16px] -rotate-12 grid-cols-2 gap-[3px]">
                        <i className="block rounded-[1px] bg-(--cyan)" />
                        <i className="block rounded-[1px] bg-(--cyan) opacity-45" />
                        <i className="block rounded-[1px] bg-(--cyan) opacity-70" />
                        <i className="block rounded-[1px] bg-(--cyan)" />
                    </span>
                    <span>inifore</span>
                </a>
                <span>API drift control plane · connected to code.</span>
                <a href="#top" className="hover:text-(--text)">
                    Back to top ↑
                </a>
            </footer>

            {activeStep && (
                <div
                    role="presentation"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setActiveStep(null);
                    }}
                    className="fixed inset-0 z-[100] grid place-items-center bg-[#030712b8] p-5 backdrop-blur-[5px]"
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="il-modal-title"
                        tabIndex={-1}
                        ref={dialogRef}
                        className="relative w-[min(510px,100%)] animate-[il-modal-in_0.18s_ease-out] bg-(--surface) p-[34px] outline-none max-[640px]:p-6"
                    >
                        <button
                            onClick={() => setActiveStep(null)}
                            aria-label="Close explanation"
                            className="absolute top-[17px] right-[17px] grid h-8 w-8 place-items-center border border-(--line) text-(--muted)"
                        >
                            <X size={18} />
                        </button>
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan)">
                            {activeStep.number} / {activeStep.eyebrow}
                        </div>
                        <div className="mt-7 text-(--cyan)">
                            {ActiveStepIcon && <ActiveStepIcon size={24} />}
                        </div>
                        <h2
                            id="il-modal-title"
                            className="my-[10px] text-[32px] tracking-[-0.05em]"
                        >
                            {activeStep.title}
                        </h2>
                        <p className="my-[12px] mb-[20px] text-[14px] leading-[1.8] text-(--muted)">
                            {activeStep.description}
                        </p>
                        <p className="text-[14px] leading-[1.8] text-(--muted)">
                            {activeStep.detail}
                        </p>
                        <div className="mt-[18px] flex flex-wrap items-center gap-3 border border-(--line) bg-(--bg) p-[14px_16px] font-mono text-[10px] text-(--muted)">
                            <span>OUTPUT</span>
                            <b className="text-(--text)">{activeStep.output}</b>
                        </div>
                        <div className="mt-[18px] flex items-center justify-between border-t border-(--line) pt-[14px] font-mono text-[10px] text-(--quiet)">
                            <span>INIFORE WORKFLOW</span>
                            <button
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
                                className="flex items-center gap-1 border border-(--line) px-3 py-[6px] text-(--muted)"
                            >
                                Next step <ArrowRight size={14} />
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
