export default function IntegrationsPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    PRODUCT / INTEGRATIONS
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Third-party API providers we watch
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    Inifore monitors third-party API contracts, not your own
                    dependencies. Providers below are supported or planned.
                    Verified providers are marked; others are on the roadmap.
                </p>

                <div className="grid grid-cols-1 gap-[32px] max-[900px]:grid-cols-2 max-[640px]:grid-cols-1">
                    <div className="border border-(--line) bg-(--surface) p-[24px]">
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
                                <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                <div className="text-[12px] font-semibold text-(--text)">Twilio</div>
                                <div className="text-[11px] text-(--muted)">Communications API · Planned</div>
                            </div>
                            <div className="flex items-center gap-[10px]">
                                <span className="w-[16px] text-[10px] font-mono text-(--muted)">○</span>
                                <div className="text-[12px] font-semibold text-(--text)">OpenAI</div>
                                <div className="text-[11px] text-(--muted)">Chat completions API · Planned</div>
                            </div>
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[24px]">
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

                    <div className="border border-(--line) bg-(--surface) p-[24px]">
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

                <div className="mt-[56px] p-[24px] border border-(--line) bg-[color-mix(in_srgb,var(--cyan)_4%,var(--surface))]">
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
        </div>
    );
}
