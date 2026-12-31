import { Link } from "react-router-dom";

export default function ProductPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    PRODUCT / OVERVIEW
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    API change intelligence for engineering teams
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    Inifore watches third-party API contracts, detects breaking
                    changes, finds where your code calls them, generates focused
                    repairs, proves each fix with deterministic gates, and opens
                    a pull request you review.
                </p>

                <div className="grid grid-cols-1 gap-[40px] max-[900px]:grid-cols-1">
                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            01 / DETECT
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Detect upstream API changes
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            We monitor provider specifications and compare new
                            versions against recorded contracts. Changes are
                            classified as breaking, potentially impactful, or
                            non-breaking — never just a raw count.
                        </p>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            02 / TRACE
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Trace changes to your code
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            Changed fields are matched to exact source locations
                            in your repository. You see the file, the line, and
                            the confidence — not a vague “might be affected”.
                        </p>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                            03 / REPAIR
                        </div>
                        <h3 className="mb-[12px] text-[20px] tracking-[-0.04em]">
                            Propose a focused fix
                        </h3>
                        <p className="max-w-[460px] text-[13px] leading-[1.85] text-(--muted)">
                            Inifore prepares a patch for the affected call sites.
                            Every fix passes red/green/conformance gates before
                            it becomes a draft PR. You review before anything
                            lands.
                        </p>
                    </div>
                </div>

                <div className="mt-[80px] border-t border-(--line) pt-[40px]">
                    <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                        04 / CAPABILITIES
                    </div>
                    <h3 className="mb-[24px] text-[24px] tracking-[-0.04em]">
                        What works today versus what is planned
                    </h3>
                    <div className="grid grid-cols-1 gap-[16px] max-[640px]:grid-cols-1">
                        <div className="flex items-center gap-10 border-b border-(--line) pb-[16px]">
                            <span className="w-[24px] text-[11px] font-mono text-(--cyan)">✓</span>
                            <div>
                                <div className="text-[12px] font-semibold text-(--text)">API change detection</div>
                                <div className="text-[11px] text-(--muted)">Stripe, Twilio, OpenAI and other third-party providers</div>
                            </div>
                        </div>
                        <div className="flex items-center gap-10 border-b border-(--line) pb-[16px]">
                            <span className="w-[24px] text-[11px] font-mono text-(--cyan)">✓</span>
                            <div>
                                <div className="text-[12px] font-semibold text-(--text)">Source-code impact tracing</div>
                                <div className="text-[11px] text-(--muted)">Changed fields mapped to exact file:line locations</div>
                            </div>
                        </div>
                        <div className="flex items-center gap-10 border-b border-(--line) pb-[16px]">
                            <span className="w-[24px] text-[11px] font-mono text-(--cyan)">✓</span>
                            <div>
                                <div className="text-[12px] font-semibold text-(--text)">Proven remediation</div>
                                <div className="text-[11px] text-(--muted)">Red/green/conformance gates on every proposed fix</div>
                            </div>
                        </div>
                        <div className="flex items-center gap-10 border-b border-(--line) pb-[16px]">
                            <span className="w-[24px] text-[11px] font-mono text-(--muted)">○</span>
                            <div>
                                <div className="text-[12px] font-semibold text-(--text)">Automatic PR merge</div>
                                <div className="text-[11px] text-(--muted)">Planned — humans always review first</div>
                            </div>
                        </div>
                        <div className="flex items-center gap-10 pb-[16px]">
                            <span className="w-[24px] text-[11px] font-mono text-(--muted)">○</span>
                            <div>
                                <div className="text-[12px] font-semibold text-(--text)">Hosted model inference</div>
                                <div className="text-[11px] text-(--muted)">Planned — currently BYOK only</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-[80px] flex flex-col gap-[24px] max-[640px]:gap-[16px]">
                    <a
                        href="https://cal.com/nerdev"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background,border-color] hover:-translate-y-0.5 hover:brightness-110"
                    >
                        Schedule a conversation
                    </a>
                    <a
                        href="#"
                        className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] border border-(--line) px-[24px] text-xs font-extrabold text-(--text) transition-all hover:bg-(--surface2)"
                    >
                        See how it works
                    </a>
                </div>
            </div>
        </div>
    );
}
