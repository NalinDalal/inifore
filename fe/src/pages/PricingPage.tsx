import { Link } from "react-router-dom";

export default function PricingPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    PRICING
                </div>
                <h1 className="mt-0 mb-[12px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Per-repo pricing
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    $29 per repo / month. 10 proven fixes included. Every PR
                    tested before it lands. No per-seat fees.
                </p>

                <div className="grid grid-cols-1 gap-[32px] max-[900px]:grid-cols-3 max-[640px]:grid-cols-1">
                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-baseline gap-2 mb-[24px]">
                            <span className="text-[32px] font-bold tracking-[-0.04em]">$0</span>
                            <span className="text-(--quiet)">/ month</span>
                        </div>
                        <div className="font-mono text-[10px] text-(--text) mb-[24px]">Free — wedge tier</div>
                        <ul className="space-y-[12px] mb-[32px] text-[12px] text-(--muted) list-none p-0">
                            <li>1 repo</li>
                            <li>1 high-churn API (e.g. Stripe, Twilio, OpenAI)</li>
                            <li>2 proven fixes per month</li>
                            <li>Deterministic red/green/conformance gates</li>
                            <li>No credit card</li>
                        </ul>
                        <a
                            href="https://cal.com/nerdev"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-[11px] font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110 w-full text-center"
                        >
                            Get started
                        </a>
                    </div>

                    <div className="border border-(--line) bg-(--surface2) p-[32px] relative">
                        <div className="absolute top-[-10px] left-1/2 -translate-x-1/2 bg-(--amber) px-4 py-[1px] rounded-full">
                            <span className="font-mono text-[9px] text-(--bg) font-bold uppercase">Most popular</span>
                        </div>
                        <div className="flex items-baseline gap-2 mb-[24px]">
                            <span className="text-[32px] font-bold tracking-[-0.04em]">$29</span>
                            <span className="text-(--quiet)">/ repo / month</span>
                        </div>
                        <div className="font-mono text-[10px] text-(--text) mb-[24px]">Pro</div>
                        <ul className="space-y-[12px] mb-[32px] text-[12px] text-(--muted) list-none p-0">
                            <li>Unlimited repos</li>
                            <li>Unlimited APIs</li>
                            <li>10 proven fixes per repo per month</li>
                            <li>Every fix proven before the PR lands</li>
                            <li>Bring your own model key (BYOK)</li>
                            <li>Fix history and audit trail</li>
                        </ul>
                        <a
                            href="https://cal.com/nerdev"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-[11px] font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110 w-full text-center"
                        >
                            Get started
                        </a>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-baseline gap-2 mb-[24px]">
                            <span className="text-[32px] font-bold tracking-[-0.04em]">$99</span>
                            <span className="text-(--quiet)">/ month</span>
                        </div>
                        <div className="font-mono text-[10px] text-(--text) mb-[24px]">Team — hero plan</div>
                        <ul className="space-y-[12px] mb-[32px] text-[12px] text-(--muted) list-none p-0">
                            <li>Up to 5 repos</li>
                            <li>Unlimited APIs</li>
                            <li>10 proven fixes per repo per month</li>
                            <li>Fix history dashboard</li>
                            <li>Priority support</li>
                            <li>BYOK — hosted version coming later</li>
                        </ul>
                        <a
                            href="mailto:admin@nerdev.in"
                            className="block inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] border border-(--line) px-[24px] text-[11px] font-extrabold text-(--text) transition-all hover:bg-(--surface2) w-full text-center"
                        >
                            Contact us
                        </a>
                    </div>
                </div>

                <div className="mt-[64px] border-t border-(--line) pt-[40px]">
                    <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                        WHAT “PROVEN FIX” MEANS
                    </div>
                    <div className="grid grid-cols-1 gap-[16px] max-[640px]:grid-cols-1">
                        <div className="flex items-center gap-3 text-[12px] text-(--muted)">
                            <span className="w-[16px] text-[10px] font-mono text-(--cyan)">1</span>
                            <span>Red gate — the failing test on base code</span>
                        </div>
                        <div className="flex items-center gap-3 text-[12px] text-(--muted)">
                            <span className="w-[16px] text-[10px] font-mono text-(--cyan)">2</span>
                            <span>Green gate — the fix passes</span>
                        </div>
                        <div className="flex items-center gap-3 text-[12px] text-(--muted)">
                            <span className="w-[16px] text-[10px] font-mono text-(--cyan)">3</span>
                            <span>Conformance gate — the fix conforms to the updated provider spec</span>
                        </div>
                    </div>
                    <p className="mt-[24px] max-w-[460px] text-[12px] leading-[1.7] text-(--quiet)">
                        No AI-generated PRs that haven't been tested. No silent
                        merges. You review before anything lands.
                    </p>
                </div>

                <div className="mt-[64px] border-t border-(--line) pt-[40px] text-[12px] text-(--quiet) max-w-[560px]">
                    <p className="mb-[12px]"><strong>Billing:</strong> Monthly or annual (17–20% discount on annual). Fixes reset monthly, no rollover.</p>
                    <p className="mb-[12px]"><strong>BYOK:</strong> Model inference costs go to your provider, not to us. A fully hosted version where we cover inference cost is coming once we have usage data.</p>
                    <p className="mb-[12px]"><strong>Why per repo?</strong> One eng lead buys for the team. Per seat punishes collaboration; per repo aligns with the risk you're insuring.</p>
                    <p className="mb-[12px]"><strong>Changes:</strong> Up or down, anytime. Overage billed at the same per-repo rate.</p>
                </div>
            </div>
        </div>
    );
}
