import {
    useEffect,
    useRef,
    useState,
    type KeyboardEvent,
    type ReactNode,
} from "react";
import { Sun, Moon } from "lucide-react";
type ProofTab = {
    id: string;
    label: string;
    title: string;
    lines: string[];
};

const tabs: ProofTab[] = [
    {
        id: "change",
        label: "Change",
        title: "Stripe changes requirements.errors",
        lines: [
            "Provider: Stripe",
            "Endpoint: POST /webhooks/account.updated",
            "Field: 200.data.object.requirements.errors",
            "Severity: breaking",
            "Detected from a structured spec, not a changelog guess",
        ],
    },
    {
        id: "impact",
        label: "Impact",
        title: "One source line is affected",
        lines: [
            "src/webhook.mjs:16",
            'status: (account.requirements?.errors ?? []).length > 0 ? "blocked" : "active"',
            "Field match: requirements.errors",
            "Confidence: field",
            "The field name is bound to the exact line that reads it",
        ],
    },
    {
        id: "repair",
        label: "Repair",
        title: "The patch distinguishes eventually due errors",
        lines: [
            "Before: any non-empty errors array marked the account blocked",
            "After: only currently due or past due errors block the account",
            "Changed files: src/webhook.mjs and test/webhook.test.mjs",
            "Regression test added for an eventually due error",
        ],
    },
    {
        id: "proof",
        label: "Proof",
        title: "3 OF 3 GATES PASSED",
        lines: [
            "Red gate: PASS, the original test failed before the fix",
            "Green gate: PASS, the fixed code passes",
            "Conformance gate: PASS, every read exists in the new spec",
            "Test integrity: preserved",
            "Draft PR #5 opened for human review",
        ],
    },
];

const codeLines = [
    {
        number: 14,
        text: "const errors = account.requirements?.errors ?? [];",
        changed: false,
    },
    {
        number: 15,
        text: "const currently_due = account.requirements?.currently_due ?? [];",
        changed: false,
    },
    {
        number: 16,
        text: "const past_due = account.requirements?.past_due ?? [];",
        changed: false,
    },
    {
        number: 17,
        text: "const eventually_due = account.requirements?.eventually_due ?? [];",
        changed: true,
    },
    {
        number: 18,
        text: "const is_blocked = errors.some((error) => {",
        changed: false,
    },
    {
        number: 19,
        text: "  return currently_due.includes(error.requirement)",
        changed: false,
    },
    {
        number: 20,
        text: "    || past_due.includes(error.requirement)",
        changed: false,
    },
    {
        number: 21,
        text: "    || !eventually_due.includes(error.requirement);",
        changed: false,
    },
    { number: 22, text: "});", changed: false },
];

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

export default function App(): ReactNode {
    const [theme, setTheme] = useState<"dark" | "light">(initialTheme);
    const [active, setActive] = useState(tabs[0].id);
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

    useEffect(() => {
        try {
            window.localStorage.setItem("inifore-public-theme", theme);
            document.documentElement.dataset.theme = theme;
        } catch {
            // Storage can be unavailable in private browsing.
        }
    }, [theme]);
    const moveTab = (index: number) => {
        setActive(tabs[index].id);
        tabRefs.current[index]?.focus();
    };

    const onTabKeyDown = (
        event: KeyboardEvent<HTMLButtonElement>,
        index: number,
    ) => {
        if (event.key === "ArrowRight") {
            event.preventDefault();
            moveTab((index + 1) % tabs.length);
        } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            moveTab((index - 1 + tabs.length) % tabs.length);
        } else if (event.key === "Home") {
            event.preventDefault();
            moveTab(0);
        } else if (event.key === "End") {
            event.preventDefault();
            moveTab(tabs.length - 1);
        }
    };

    const dark = theme === "dark";
    const githubHref = "http://127.0.0.1:3000/api/v1/auth/github?next=%2F";

    return (
        <div className={`page ${dark ? "page-dark" : "page-light"}`}>
            <a href="#top" className="skip-link">
                Skip to content
            </a>

            <header className="site-header">
                <a className="brand" href="#top">
                    <span className="brand-mark" aria-hidden="true" />
                    INIFORE
                </a>
                <nav className="site-nav" aria-label="Primary">
                    <a href="#how">How it works</a>
                    <a href="#proof">Proof</a>
                    <a href="#limits">Limits</a>
                    <a href="#start">Start</a>
                </nav>
                <div className="header-actions">
                    <button
                        className="theme-toggle cursor-pointer border-0 bg-transparent p-0 outline-none"
                        aria-pressed={theme === "dark"}
                        aria-label="Toggle theme"
                        onClick={() =>
                            setTheme(theme === "dark" ? "light" : "dark")
                        }
                    >
                        {theme === "dark" ? (
                            <Sun size={20} />
                        ) : (
                            <Moon size={20} />
                        )}
                    </button>
                    <a className="button button-primary" href={githubHref}>
                        Sign in{" "}
                        <svg
                            xmlns={"http://www.w3.org/2000/svg"}
                            fill={"#000000"}
                            width={"1em"}
                            height={"1em"}
                            viewBox={"0 -0.5 25 25"}
                            aria-hidden={"true"}
                            focusable={"false"}
                        >
                            <path
                                d={
                                    "m12.301 0h.093c2.242 0 4.34.613 6.137 1.68l-.055-.031c1.871 1.094 3.386 2.609 4.449 4.422l.031.058c1.04 1.769 1.654 3.896 1.654 6.166 0 5.406-3.483 10-8.327 11.658l-.087.026c-.063.02-.135.031-.209.031-.162 0-.312-.054-.433-.144l.002.001c-.128-.115-.208-.281-.208-.466 0-.005 0-.01 0-.014v.001q0-.048.008-1.226t.008-2.154c.007-.075.011-.161.011-.249 0-.792-.323-1.508-.844-2.025.618-.061 1.176-.163 1.718-.305l-.076.017c.573-.16 1.073-.373 1.537-.642l-.031.017c.508-.28.938-.636 1.292-1.058l.006-.007c.372-.476.663-1.036.84-1.645l.009-.035c.209-.683.329-1.468.329-2.281 0-.045 0-.091-.001-.136v.007c0-.022.001-.047.001-.072 0-1.248-.482-2.383-1.269-3.23l.003.003c.168-.44.265-.948.265-1.479 0-.649-.145-1.263-.404-1.814l.011.026c-.115-.022-.246-.035-.381-.035-.334 0-.649.078-.929.216l.012-.005c-.568.21-1.054.448-1.512.726l.038-.022-.609.384c-.922-.264-1.981-.416-3.075-.416s-2.153.152-3.157.436l.081-.02q-.256-.176-.681-.433c-.373-.214-.814-.421-1.272-.595l-.066-.022c-.293-.154-.64-.244-1.009-.244-.124 0-.246.01-.364.03l.013-.002c-.248.524-.393 1.139-.393 1.788 0 .531.097 1.04.275 1.509l-.01-.029c-.785.844-1.266 1.979-1.266 3.227 0 .025 0 .051.001.076v-.004c-.001.039-.001.084-.001.13 0 .809.12 1.591.344 2.327l-.015-.057c.189.643.476 1.202.85 1.693l-.009-.013c.354.435.782.793 1.267 1.062l.022.011c.432.252.933.465 1.46.614l.046.011c.466.125 1.024.227 1.595.284l.046.004c-.431.428-.718 1-.784 1.638l-.001.012c-.207.101-.448.183-.699.236l-.021.004c-.256.051-.549.08-.85.08-.022 0-.044 0-.066 0h.003c-.394-.008-.756-.136-1.055-.348l.006.004c-.371-.259-.671-.595-.881-.986l-.007-.015c-.198-.336-.459-.614-.768-.827l-.009-.006c-.225-.169-.49-.301-.776-.38l-.016-.004-.32-.048c-.023-.002-.05-.003-.077-.003-.14 0-.273.028-.394.077l.007-.003q-.128.072-.08.184c.039.086.087.16.145.225l-.001-.001c.061.072.13.135.205.19l.003.002.112.08c.283.148.516.354.693.603l.004.006c.191.237.359.505.494.792l.01.024.16.368c.135.402.38.738.7.981l.005.004c.3.234.662.402 1.057.478l.016.002c.33.064.714.104 1.106.112h.007c.045.002.097.002.15.002.261 0 .517-.021.767-.062l-.027.004.368-.064q0 .609.008 1.418t.008.873v.014c0 .185-.08.351-.208.466h-.001c-.119.089-.268.143-.431.143-.075 0-.147-.011-.214-.032l.005.001c-4.929-1.689-8.409-6.283-8.409-11.69 0-2.268.612-4.393 1.681-6.219l-.032.058c1.094-1.871 2.609-3.386 4.422-4.449l.058-.031c1.739-1.034 3.835-1.645 6.073-1.645h.098-.005zm-7.64 17.666q.048-.112-.112-.192-.16-.048-.208.032-.048.112.112.192.144.096.208-.032zm.497.545q.112-.08-.032-.256-.16-.144-.256-.048-.112.08.032.256.159.157.256.047zm.48.72q.144-.112 0-.304-.128-.208-.272-.096-.144.08 0 .288t.272.112zm.672.673q.128-.128-.064-.304-.192-.192-.32-.048-.144.128.064.304.192.192.32.044zm.913.4q.048-.176-.208-.256-.24-.064-.304.112t.208.24q.24.097.304-.096zm1.009.08q0-.208-.272-.176-.256 0-.256.176 0 .208.272.176.256.001.256-.175zm.929-.16q-.032-.176-.288-.144-.256.048-.224.24t.288.128.225-.224z"
                                }
                            />
                        </svg>
                    </a>
                </div>
            </header>

            <main id="top">
                <section className="hero">
                    <div className="hero-wrap">
                        <div className="hero-copy">
                            <p className="eyebrow">API drift control plane</p>
                            <h1>
                                A provider changes one field. Your code should
                                notice before customers do.
                            </h1>
                            <p className="hero-text">
                                Inifore watches the provider APIs your code
                                depends on, binds a changed field to the exact
                                source line, and proves the repair before you
                                review it.
                            </p>
                            <div className="hero-actions">
                                <a
                                    className="button button-primary"
                                    href={githubHref}
                                >
                                    Sign in with GitHub
                                </a>
                                <a
                                    className="button button-secondary"
                                    href="#proof"
                                >
                                    See the proof
                                </a>
                            </div>
                            <p className="hero-note">
                                Built for teams whose code outlives the provider
                                version they started on.
                            </p>
                        </div>

                        <div className="hero-visual">
                            <div className="change-flow">
                                <div className="flow-step">
                                    <span className="step-badge">1</span>
                                    <div className="flow-content">
                                        <div className="flow-meta">
                                            Provider change
                                        </div>
                                        <div className="flow-title">
                                            Stripe requirements.errors
                                        </div>
                                        <div className="flow-detail">
                                            now includes eventually due values
                                        </div>
                                    </div>
                                </div>
                                <div className="flow-arrow">→</div>
                                <div className="flow-step">
                                    <span className="step-badge">2</span>
                                    <div className="flow-content">
                                        <div className="flow-meta">Impact</div>
                                        <div className="flow-title">
                                            src/webhook.mjs:16
                                        </div>
                                        <div className="flow-detail">
                                            field requirements.errors
                                        </div>
                                    </div>
                                </div>
                                <div className="flow-arrow">→</div>
                                <div className="flow-step">
                                    <span className="step-badge">3</span>
                                    <div className="flow-content">
                                        <div className="flow-meta">Repair</div>
                                        <div className="flow-title">
                                            Block only due errors
                                        </div>
                                        <div className="flow-detail">
                                            currently due or past due only
                                        </div>
                                    </div>
                                </div>
                                <div className="flow-arrow">→</div>
                                <div className="flow-step">
                                    <span className="step-badge">4</span>
                                    <div className="flow-content">
                                        <div className="flow-meta">Proof</div>
                                        <div className="flow-title">
                                            3 OF 3 GATES PASSED
                                        </div>
                                        <div className="flow-detail">
                                            Draft PR #5 for human review
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="code-window">
                                <div className="code-window-header">
                                    <span
                                        className="dot dot-red"
                                        aria-hidden="true"
                                    />
                                    <span
                                        className="dot dot-yellow"
                                        aria-hidden="true"
                                    />
                                    <span
                                        className="dot dot-green"
                                        aria-hidden="true"
                                    />
                                    <span className="code-window-title">
                                        src/webhook.mjs
                                    </span>
                                </div>
                                <pre className="code-block">
                                    <code>
                                        {codeLines.map((line) => (
                                            <div
                                                key={line.number}
                                                className={`code-line ${line.changed ? "code-line-changed" : ""}`}
                                            >
                                                <span className="code-line-number">
                                                    {line.number}
                                                </span>
                                                <span className="code-line-text">
                                                    {line.text}
                                                </span>
                                            </div>
                                        ))}
                                    </code>
                                </pre>
                            </div>
                        </div>
                    </div>
                </section>

                <section
                    className="provider-strip"
                    aria-label="Supported providers"
                >
                    <span>Stripe</span>
                    <span>GitHub</span>
                    <span>Twilio</span>
                    <span>OpenAI</span>
                    <span>Anthropic</span>
                    <span>AWS</span>
                    <span>Slack</span>
                    <span>Zendesk</span>
                </section>

                <section id="how" className="section">
                    <p className="section-kicker">The loop</p>
                    <h2>A promise, a diff, a fix, a proof.</h2>
                    <div className="loop-grid loop-grid-bento">
                        <article className="bento-span-2">
                            <span>01</span>
                            <h3>Watch</h3>
                            <p>
                                Capture the baseline and the fields your code
                                actually reads.
                            </p>
                        </article>
                        <article className="bento-span-1">
                            <span>02</span>
                            <h3>Detect</h3>
                            <p>
                                Diff provider specs and classify what changed.
                            </p>
                        </article>
                        <article className="bento-span-1">
                            <span>03</span>
                            <h3>Match</h3>
                            <p>
                                Bind the changed field to exact source lines,
                                not guesses.
                            </p>
                        </article>
                        <article className="bento-span-2">
                            <span>04</span>
                            <h3>Fix</h3>
                            <p>
                                The Inifore agent investigates and repairs the
                                affected code.
                            </p>
                        </article>
                        <article className="bento-span-2">
                            <span>05</span>
                            <h3>Prove</h3>
                            <p>
                                Run red, green, and conformance gates before
                                delivery.
                            </p>
                        </article>
                    </div>
                </section>

                <section id="proof" className="section section-alt">
                    <div className="proof-layout">
                        <div>
                            <p className="section-kicker">Recorded proof</p>
                            <h2>The change record is the product.</h2>
                            <p>
                                This is one real fixture run, not a mockup. It
                                shows a breaking Stripe change, the exact line
                                that reads it, the repair, and the gates that
                                had to pass.
                            </p>
                            <p>
                                It is not live production traffic. It is a
                                controlled run with a recorded before and after
                                spec.
                            </p>
                        </div>
                        <div className="proof-panel">
                            <div
                                className="tab-list"
                                role="tablist"
                                aria-label="Recorded proof"
                            >
                                {tabs.map((tab, index) => (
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
                                        className={
                                            active === tab.id
                                                ? "tab tab-active"
                                                : "tab"
                                        }
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                            {tabs.map((tab) => (
                                <div
                                    key={tab.id}
                                    id={`proof-panel-${tab.id}`}
                                    role="tabpanel"
                                    aria-labelledby={`proof-tab-${tab.id}`}
                                    hidden={active !== tab.id}
                                    className="tab-panel"
                                >
                                    <h3>{tab.title}</h3>
                                    <ul>
                                        {tab.lines.map((line) => (
                                            <li key={line}>{line}</li>
                                        ))}
                                    </ul>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                <section id="limits" className="section">
                    <p className="section-kicker">Honest limits</p>
                    <h2>What Inifore cannot do.</h2>
                    <div className="limits-grid">
                        <p>
                            The agent does not grade its own work. Detection,
                            matching, and gates are deterministic.
                        </p>
                        <p>
                            Any failed gate means unproven. No merge and no
                            silent delivery.
                        </p>
                        <p>
                            Static discovery can miss dynamic or indirect data
                            flow. Proof covers tests and conformance, not live
                            production traffic.
                        </p>
                    </div>
                </section>

                <section id="start" className="section section-alt">
                    <div className="cta-card">
                        <div>
                            <h2>Start with a repo</h2>
                            <p>
                                Connect a repository, watch the next provider
                                change, and review the draft before anything is
                                merged.
                            </p>
                        </div>
                        <div className="cta-actions">
                            <a
                                className="button button-primary"
                                href={githubHref}
                            >
                                Sign in with GitHub
                            </a>
                        </div>
                        <p className="cta-note">
                            Merging stays a human action.
                        </p>
                    </div>
                </section>
            </main>

            <footer className="site-footer">
                <span>INIFORE, API drift control plane</span>
                <span>Draft pull requests only. No merges. No deploys.</span>
            </footer>
        </div>
    );
}
