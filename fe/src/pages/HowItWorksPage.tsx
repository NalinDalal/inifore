export default function HowItWorksPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    PRODUCT / HOW IT WORKS
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    From external change to a repair you can review
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    One connected workflow. Every step leaves evidence behind.
                    Detect the change, trace it to your code, propose a fix, and
                    prove it before anything lands.
                </p>

                <div className="grid grid-cols-1 gap-[56px] max-[900px]:grid-cols-1">
                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 01
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Monitor API dependencies
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            Connect your repository. Inifore reads the provider
                            specifications your code depends on and builds a map
                            between external contract fields and the places your
                            code consumes them.
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            Repository access · GitHub · Read-only
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 02
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Detect API changes
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            When a provider specification changes, Inifore
                            compares the recorded contract with the new one. It
                            classifies the difference and keeps the evidence
                            attached to the changed field.
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            Structured change record · Evidence attached
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 03
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Trace to affected code
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            A provider change only matters when your code depends
                            on it. Inifore connects changed fields to matching
                            source locations and reports match confidence.
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            file:line · Match confidence
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 04
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Propose a focused fix
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            The agent investigates a repair using change and
                            impact evidence. The result is a proposed patch — not
                            an automatic merge.
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            Reviewable diff · Draft pull request
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 05
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Prove it with gates
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            Every fix passes three deterministic gates before it
                            becomes a PR: red (test fails on base), green (fix
                            passes), conformance (fix matches updated spec).
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            Red gate · Green gate · Conformance gate
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            STEP 06
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Human review
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            The final record brings the provider change, affected
                            code, proposed repair and verification results into
                            one place. A human reviews and decides what happens
                            next.
                        </p>
                        <div className="mt-[20px] font-mono text-[11px] text-(--quiet)">
                            Draft PR · You merge · You deploy
                        </div>
                    </div>
                </div>

                <div className="mt-[80px] border-t border-(--line) pt-[40px] text-center">
                    <p className="max-w-[460px] mx-auto mb-[24px] text-[13px] leading-[1.85] text-(--muted)">
                        This is not a one-click “AI fix”. It is a traceable
                        process that keeps the evidence and the human reviewer
                        in the loop.
                    </p>
                    <a
                        href="https://cal.com/nerdev"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background,border-color] hover:-translate-y-0.5 hover:brightness-110"
                    >
                        Schedule a conversation
                    </a>
                </div>
            </div>
        </div>
    );
}
