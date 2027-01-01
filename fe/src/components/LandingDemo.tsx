import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";

type Stage = {
    step: string;
    id: string;
    label: string;
};

const stages: Stage[] = [
    { step: "01", id: "detect", label: "Detect" },
    { step: "02", id: "impact", label: "Impact" },
    { step: "03", id: "repair", label: "Repair" },
    { step: "04", id: "proof", label: "Proof" },
];

export default function LandingDemo() {
    const [stage, setStage] = useState(0);
    const timers = useRef<number[]>([]);

    const clearTimers = () => {
        for (const id of timers.current) window.clearTimeout(id);
        timers.current = [];
    };

    const play = () => {
        clearTimers();
        const reduced =
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduced) {
            setStage(stages.length - 1);
            return;
        }
        setStage(0);
        for (let i = 1; i < stages.length; i += 1) {
            timers.current.push(
                window.setTimeout(() => setStage(i), i * 2200),
            );
        }
    };

    useEffect(() => {
        play();
        return clearTimers;
    }, []);

    const choose = (index: number) => {
        clearTimers();
        setStage(index);
    };

    return (
        <figure className="m-0 pr-2 pb-2">
            <div className="il-panel-shadow overflow-hidden border border-(--line-strong) bg-(--surface)">
                {/* Artifact masthead */}
                <div className="flex items-center justify-between gap-3 border-b border-(--line) px-4 py-3 sm:px-5">
                    <div className="flex min-w-0 items-center gap-3">
                        <span
                            className="grid shrink-0 grid-cols-2 gap-[2px]"
                            aria-hidden
                        >
                            <span className="h-[6px] w-[6px] bg-(--text)" />
                            <span className="h-[6px] w-[6px] bg-(--text) opacity-40" />
                            <span className="h-[6px] w-[6px] bg-(--text) opacity-70" />
                            <span className="h-[6px] w-[6px] bg-(--accent)" />
                        </span>
                        <span className="truncate font-mono text-[10px] tracking-[0.1em] text-(--text) uppercase">
                            Inifore{" "}
                            <span className="text-(--accent-text)">/</span>{" "}
                            Change record
                        </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                        <span className="hidden items-center gap-1.5 font-mono text-[9px] tracking-[0.12em] text-(--quiet) uppercase sm:inline-flex">
                            <span className="h-[6px] w-[6px] bg-(--ok)" />
                            Recorded example
                        </span>
                        <button
                            type="button"
                            onClick={play}
                            aria-label="Replay demo"
                            className="grid h-8 w-8 place-items-center border border-(--line-strong) text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                        >
                            <RotateCcw size={13} />
                        </button>
                    </div>
                </div>

                {/* Stage rail */}
                <div className="grid grid-cols-4 border-b border-(--line)">
                    {stages.map((item, index) => {
                        const done = index < stage;
                        const current = index === stage;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-pressed={current}
                                aria-label={item.label}
                                onClick={() => choose(index)}
                                className={`relative flex flex-col items-start gap-1.5 border-r border-(--line) px-2.5 py-3 text-left font-mono text-[9.5px] tracking-[0.06em] uppercase transition-colors last:border-r-0 focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-inset focus-visible:outline-none sm:flex-row sm:items-center sm:gap-2.5 sm:px-4 sm:text-[10px] ${
                                    current
                                        ? "bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--text)"
                                        : "text-(--quiet) hover:bg-(--surface2) hover:text-(--muted)"
                                }`}
                            >
                                <span
                                    className={`grid h-[18px] w-[18px] shrink-0 place-items-center border text-[8px] ${
                                        done
                                            ? "border-(--ok) bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-(--ok)"
                                            : current
                                              ? "border-(--accent) bg-(--accent) text-(--accent-ink)"
                                              : "border-(--line-strong) text-(--quiet)"
                                    }`}
                                >
                                    {done ? <Check size={10} /> : item.step}
                                </span>
                                <span>{item.label}</span>
                                {current && (
                                    <span
                                        aria-hidden
                                        className="absolute inset-x-0 bottom-0 h-[2px] bg-(--accent)"
                                    />
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* Stage body */}
                <div className="min-h-[340px] p-4 sm:min-h-[252px] sm:p-6">
                    <div
                        key={stage}
                        className="il-stage-in grid gap-5 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-7"
                    >
                        {stage === 0 && (
                            <>
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[9px] tracking-[0.1em] text-(--quiet) uppercase">
                                        <span>
                                            01 / Provider spec · Stripe
                                        </span>
                                        <span className="text-(--warn)">
                                            Breaking · field removed
                                        </span>
                                    </div>
                                    <h3 className="mt-3 text-[clamp(21px,1.9vw,26px)] leading-[1.08] font-medium tracking-[-0.035em]">
                                        A contract field changes.
                                    </h3>
                                    <p className="mt-2.5 max-w-[360px] text-[13px] leading-[1.65] text-(--muted)">
                                        A spec diff is classified and
                                        attached to the exact field — not a
                                        changelog guess.
                                    </p>
                                </div>
                                <div className="il-code min-w-0 overflow-hidden">
                                    <div className="flex items-center justify-between gap-3 border-b border-(--line) px-3.5 py-2 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                                        <span className="truncate">
                                            stripe/openapi.json
                                        </span>
                                        <span className="shrink-0">
                                            200 · response
                                        </span>
                                    </div>
                                    <pre className="overflow-x-auto px-4 py-3 font-mono text-[10.5px] leading-[1.85] sm:text-[11.5px]">
                                        <span className="text-(--muted)">
                                            {"  requirements: {"}
                                        </span>
                                        {"\n"}
                                        <span className="block bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] text-(--warn)">
                                            {"-   errors: { type: array }"}
                                        </span>
                                        <span className="text-(--muted)">
                                            {"    currently_due: { type: array }"}
                                        </span>
                                        {"\n"}
                                        <span className="text-(--muted)">
                                            {"    eventually_due: { type: array }"}
                                        </span>
                                        {"\n"}
                                        <span className="text-(--muted)">
                                            {"  }"}
                                        </span>
                                    </pre>
                                </div>
                            </>
                        )}

                        {stage === 1 && (
                            <>
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[9px] tracking-[0.1em] text-(--quiet) uppercase">
                                        <span>
                                            02 / Source match · repository
                                        </span>
                                        <span className="text-(--accent-text)">
                                            Exact line
                                        </span>
                                    </div>
                                    <h3 className="mt-3 text-[clamp(21px,1.9vw,26px)] leading-[1.08] font-medium tracking-[-0.035em]">
                                        One call site reads it.
                                    </h3>
                                    <p className="mt-2.5 max-w-[360px] text-[13px] leading-[1.65] text-(--muted)">
                                        The changed field is traced to the
                                        exact file and line where your code
                                        depends on it.
                                    </p>
                                </div>
                                <div className="il-code min-w-0 overflow-hidden">
                                    <div className="flex items-center justify-between gap-3 border-b border-(--line) px-3.5 py-2 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                                        <span className="truncate">
                                            src/webhook.mjs
                                        </span>
                                        <span className="shrink-0">
                                            Line 16
                                        </span>
                                    </div>
                                    <div className="overflow-x-auto px-4 py-3 font-mono text-[10.5px] leading-[1.9] sm:text-[11.5px]">
                                        <div className="flex">
                                            <span className="mr-3 w-5 shrink-0 text-right text-(--quiet)">
                                                14
                                            </span>
                                            <span className="text-(--muted)">
                                                const account =
                                                event.data.object;
                                            </span>
                                        </div>
                                        <div className="flex">
                                            <span className="mr-3 w-5 shrink-0 text-right text-(--quiet)">
                                                15
                                            </span>
                                            <span className="text-(--muted)">
                                                const errors =
                                            </span>
                                        </div>
                                        <div className="-mx-2 flex border-l-2 border-(--accent) bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-2 text-(--text)">
                                            <span className="mr-3 w-5 shrink-0 text-right text-(--accent-text)">
                                                16
                                            </span>
                                            <span className="whitespace-pre">
                                                {"  "}account.requirements?.errors ??
                                                []
                                            </span>
                                        </div>
                                    </div>
                                    <div className="border-t border-(--line) px-3.5 py-2 font-mono text-[9px] tracking-[0.06em] text-(--accent-text) uppercase">
                                        ↑ Matched field: requirements.errors
                                    </div>
                                </div>
                            </>
                        )}

                        {stage === 2 && (
                            <>
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[9px] tracking-[0.1em] text-(--quiet) uppercase">
                                        <span>
                                            03 / Proposed patch · 2 files
                                        </span>
                                        <span className="text-(--ok)">
                                            Focused diff
                                        </span>
                                    </div>
                                    <h3 className="mt-3 text-[clamp(21px,1.9vw,26px)] leading-[1.08] font-medium tracking-[-0.035em]">
                                        A repair that matches the new
                                        contract.
                                    </h3>
                                    <p className="mt-2.5 max-w-[360px] text-[13px] leading-[1.65] text-(--muted)">
                                        The fix distinguishes eventually-due
                                        errors and adds a regression test for
                                        them.
                                    </p>
                                </div>
                                <div className="il-code min-w-0 overflow-hidden">
                                    <div className="flex items-center justify-between gap-3 border-b border-(--line) px-3.5 py-2 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                                        <span className="truncate">
                                            src/webhook.mjs
                                        </span>
                                        <span className="shrink-0">
                                            + test/webhook.test.mjs
                                        </span>
                                    </div>
                                    <pre className="overflow-x-auto py-2 font-mono text-[10.5px] leading-[1.85] sm:text-[11.5px]">
                                        <span className="block bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] px-4 text-(--danger)">
                                            {"- const blocked = errors.length > 0;"}
                                        </span>
                                        <span className="block bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-4 text-(--ok)">
                                            {"+ const blocked = currently_due.length > 0;"}
                                        </span>
                                        <span className="block bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-4 text-(--ok)">
                                            {"+ // eventually_due is reported, not blocking"}
                                        </span>
                                        <span className="block bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-4 text-(--ok)">
                                            {"+ test: 'treats eventually_due as non-blocking'"}
                                        </span>
                                    </pre>
                                </div>
                            </>
                        )}

                        {stage === 3 && (
                            <>
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[9px] tracking-[0.1em] text-(--quiet) uppercase">
                                        <span>
                                            04 / Verification · deterministic
                                        </span>
                                        <span className="text-(--ok)">
                                            3 / 3 gates passed
                                        </span>
                                    </div>
                                    <h3 className="mt-3 text-[clamp(21px,1.9vw,26px)] leading-[1.08] font-medium tracking-[-0.035em]">
                                        Proven before it becomes a PR.
                                    </h3>
                                    <p className="mt-2.5 max-w-[360px] text-[13px] leading-[1.65] text-(--muted)">
                                        Every gate runs separately from the
                                        agent. A failed gate leaves the fix
                                        unproven.
                                    </p>
                                </div>
                                <div className="il-code min-w-0 p-4">
                                    <div className="flex items-center justify-between gap-3 border-b border-(--line) pb-2.5 font-mono text-[9px] tracking-[0.06em] text-(--quiet) uppercase">
                                        <span>Verification gates</span>
                                        <span className="text-(--ok)">
                                            3 / 3 passed
                                        </span>
                                    </div>
                                    <div>
                                        {[
                                            ["Red gate", "Fails on base"],
                                            ["Green gate", "Passes on fix"],
                                            ["Conformance", "Matches new spec"],
                                        ].map(([name, detail]) => (
                                            <div
                                                key={name}
                                                className="flex items-center justify-between gap-3 border-b border-(--line) py-2.5 last:border-b-0"
                                            >
                                                <div className="flex min-w-0 items-center gap-2.5 text-[12.5px]">
                                                    <span className="grid h-[18px] w-[18px] shrink-0 place-items-center border border-(--ok) bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-(--ok)">
                                                        <Check size={11} />
                                                    </span>
                                                    <span className="truncate text-(--text)">
                                                        {name}
                                                    </span>
                                                    <span className="truncate font-mono text-[10px] text-(--quiet)">
                                                        · {detail}
                                                    </span>
                                                </div>
                                                <span className="shrink-0 font-mono text-[9px] tracking-[0.1em] text-(--ok) uppercase">
                                                    Pass
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-(--line-strong) bg-[color-mix(in_srgb,var(--ok)_8%,transparent)] px-3 py-2 font-mono text-[9px] tracking-[0.06em] text-(--muted) uppercase">
                                        <span>Draft PR #5 opened</span>
                                        <span className="text-(--ok)">
                                            Ready for human review
                                        </span>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {/* Artifact footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--line) px-4 py-2.5 font-mono text-[9px] tracking-[0.08em] text-(--quiet) uppercase sm:px-5">
                    <span>Stripe · requirements.errors</span>
                    <span className="flex items-center gap-3">
                        <span>Stage 0{stage + 1} / 04</span>
                        <span className="flex items-center gap-1.5">
                            <span
                                className={`h-[6px] w-[6px] ${
                                    stage === 3
                                        ? "bg-(--ok)"
                                        : "bg-(--accent)"
                                }`}
                            />
                            {stage === 3
                                ? "Ready for review"
                                : "In progress"}
                        </span>
                    </span>
                </div>
            </div>
            <figcaption className="mt-4 px-1 text-center font-mono text-[9.5px] tracking-[0.08em] text-(--quiet) uppercase">
                Recorded fixture · not live production traffic
            </figcaption>
        </figure>
    );
}
