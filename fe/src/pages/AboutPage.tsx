export default function AboutPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    COMPANY / ABOUT
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    About Inifore
                </h1>
                <p className="max-w-[560px] mb-[40px] text-[13px] leading-[1.85] text-(--muted)">
                    Inifore is API change intelligence for engineering teams.
                    We detect upstream API changes, trace them to your code,
                    propose fixes, and prove them before they become production
                    problems.
                </p>

                <div className="grid grid-cols-1 gap-[56px] max-[900px]:grid-cols-2">
                    <div>
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            THE PROBLEM
                        </div>
                        <h3 className="mb-[16px] text-[20px] tracking-[-0.04em]">
                            API changes don't stay inside the API
                        </h3>
                        <p className="mb-[20px] text-[13px] leading-[1.85] text-(--muted)">
                            API providers change their contracts. Fields are
                            renamed, removed, retyped. Most teams find out
                            through changelogs, failing tests, or production
                            incidents — none of which tell you which parts of
                            your code depend on what changed.
                        </p>
                        <p className="mb-[20px] text-[13px] leading-[1.85] text-(--muted)">
                            Inifore exists to close that gap: detect the change,
                            find the affected code, propose a fix, and prove it
                            works — before it reaches your users.
                        </p>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            OUR APPROACH
                        </div>
                        <div className="space-y-[20px]">
                            <div>
                                <div className="mb-[4px] text-[12px] font-semibold text-(--text)">Detect, trace, repair, prove</div>
                                <div className="text-[12px] text-(--muted)">Every change leaves evidence. Every fix passes gates before it becomes a PR.</div>
                            </div>
                            <div>
                                <div className="mb-[4px] text-[12px] font-semibold text-(--text)">Per-repo, not per-seat</div>
                                <div className="text-[12px] text-(--muted)">You have 30 repos, not “12 APIs watched.” Price scales with your codebase, not your headcount.</div>
                            </div>
                            <div>
                                <div className="mb-[4px] text-[12px] font-semibold text-(--text)">BYOK model</div>
                                <div className="text-[12px] text-(--muted)">You bring your own model key. We charge for orchestration and verification — not inference.</div>
                            </div>
                            <div>
                                <div className="mb-[4px] text-[12px] font-semibold text-(--text)">Human in control</div>
                                <div className="text-[12px] text-(--muted)">Draft pull requests only. Your team reviews and decides what merges.</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
