export default function ContactPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    COMPANY / CONTACT
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Get in touch
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    Whether you want to become a design partner, discuss your
                    API integration problems, or just say hello — we read every
                    message.
                </p>

                <div className="grid grid-cols-1 gap-[40px] max-[900px]:grid-cols-2">
                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[20px]">
                            EMAIL
                        </div>
                        <div className="space-y-[20px]">
                            <div className="flex flex-col gap-[4px]">
                                <span className="text-[11px] text-(--quiet)">General</span>
                                <a href="mailto:admin@nerdev.in" className="text-[13px] text-(--text) hover:text-(--cyan) font-mono">admin@nerdev.in</a>
                            </div>
                            <div className="flex flex-col gap-[4px]">
                                <span className="text-[11px] text-(--quiet)">Support</span>
                                <a href="mailto:admin@nerdev.in" className="text-[13px] text-(--text) hover:text-(--cyan) font-mono">admin@nerdev.in</a>
                            </div>
                            <div className="flex flex-col gap-[4px]">
                                <span className="text-[11px] text-(--quiet)">Security</span>
                                <a href="mailto:admin@nerdev.in" className="text-[13px] text-(--text) hover:text-(--cyan) font-mono">admin@nerdev.in</a>
                            </div>
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[20px]">
                            SCHEDULE A CONVERSATION
                        </div>
                        <p className="text-[12px] leading-[1.7] text-(--muted) mb-[20px]">
                            Book a 20–30 minute discovery conversation about your
                            third-party API dependencies and integration
                            maintenance problems.
                        </p>
                        <a
                            href="https://cal.com/nerdev"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110 w-full text-center"
                        >
                            Book via Cal.com
                        </a>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[20px]">
                            BECOME A DESIGN PARTNER
                        </div>
                        <p className="text-[12px] leading-[1.7] text-(--muted) mb-[20px]">
                            Help shape Inifore. Apply to pilot the product with
                            your team and your API integrations.
                        </p>
                        <a
                            href="/design-partners"
                            className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] border border-(--line) px-[24px] text-xs font-extrabold text-(--text) transition-all hover:bg-(--surface2) w-full text-center"
                        >
                            Apply now
                        </a>
                    </div>
                </div>
            </div>
        </div>
    );
}
