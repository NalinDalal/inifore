import { useState } from "react";

export default function DesignPartnersPage() {
    const [submitted, setSubmitted] = useState(false);

    const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSubmitted(true);
    };

    if (submitted) {
        return (
            <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px] flex flex-col items-center justify-center">
                <div className="text-center px-[34px] py-[80px] max-[640px]:px-[18px]">
                    <div className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-[6px] bg-[color-mix(in_srgb,var(--teal)_13%,var(--teal))] text-(--teal) font-bold text-[12px] mb-[16px]">✓</div>
                    <h1 className="mb-[16px] text-[clamp(34px,4vw,40px)] tracking-[-0.04em] text-(--text)">Application submitted</h1>
                    <p className="max-w-[320px] mx-auto mb-[32px] text-[13px] leading-[1.85] text-(--muted)">
                        Thank you. We'll review your application and be in touch
                        shortly to schedule a discovery conversation.
                    </p>
                    <a
                        href="https://cal.com/nerdev"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110"
                    >
                        Schedule a conversation now
                    </a>
                </div>
            </div>
        );
    }

    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="grid grid-cols-1 gap-[56px] max-[900px]:grid-cols-2 max-[900px]:gap-[72px]">
                    <div>
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                            COMPANY / DESIGN PARTNERS
                        </div>
                        <h1 className="mt-0 mb-[12px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                            Become a design partner
                        </h1>
                        <p className="max-w-[460px] mb-[32px] text-[13px] leading-[1.85] text-(--muted)">
                            Help shape Inifore. We're looking for engineering
                            teams that depend on third-party APIs and want to
                            pilot the product with their real integrations.
                        </p>
                        <div className="space-y-[20px]">
                            <div className="flex items-start gap-[12px]">
                                <span className="mt-[2px] w-[16px] h-[16px] rounded-[2px] bg-(--teal) text-[10px] text-(--bg) flex items-center justify-center font-bold">✓</span>
                                <div>
                                    <div className="text-[12px] font-semibold text-(--text)">Early access</div>
                                    <div className="text-[11px] text-(--muted)">Get Inifore before general availability</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-[12px]">
                                <span className="mt-[2px] w-[16px] h-[16px] rounded-[2px] bg-(--teal) text-[10px] text-(--bg) flex items-center justify-center font-bold">✓</span>
                                <div>
                                    <div className="text-[12px] font-semibold text-(--text)">Shape the roadmap</div>
                                    <div className="text-[11px] text-(--muted)">Your feedback directly influences what we build</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-[12px]">
                                <span className="mt-[2px] w-[16px] h-[16px] rounded-[2px] bg-(--teal) text-[10px] text-(--bg) flex items-center justify-center font-bold">✓</span>
                                <div>
                                    <div className="text-[12px] font-semibold text-(--text)">Preferential pricing</div>
                                    <div className="text-[11px] text-(--muted)">Special rates for design partners</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px] max-[640px]:p-[24px]">
                        <form onSubmit={handleSubmit} className="space-y-[16px]">
                            <div className="flex items-center gap-2.25 font-mono text-[9px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[16px]">
                                APPLICATION
                            </div>
                            <div className="space-y-[16px]">
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Name *</label>
                                    <input type="text" required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="Your full name" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Work email *</label>
                                    <input type="email" required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="you@company.com" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Company *</label>
                                    <input type="text" required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="Company name" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Role *</label>
                                    <input type="text" required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="e.g. Engineering Lead, CTO" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Third-party APIs you use *</label>
                                    <input type="text" required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="e.g. Stripe, Twilio, OpenAI, GitHub" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Languages / frameworks</label>
                                    <input type="text" className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="e.g. TypeScript, React, Python" />
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Have you experienced API breaking changes? *</label>
                                    <select required className="w-full h-[36px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)">
                                        <option value="">Select one</option>
                                        <option value="yes">Yes, recently</option>
                                        <option value="no">No</option>
                                        <option value="unsure">Not sure</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-[2px] text-[11px] font-semibold text-(--text)">Description of the incident</label>
                                    <textarea rows={3} className="w-full h-[72px] rounded-[4px] border border-(--line) bg-(--bg) px-[12px] text-[12px] text-(--text) focus:outline-none focus:border-(--cyan)" placeholder="What broke, how you found it, how long it took to fix" />
                                </div>
                                <div className="flex items-start gap-[10px]">
                                    <input type="checkbox" required className="mt-[2px] w-[4] h-[4] rounded border border-(--line) bg-(--bg) text-(--teal) focus:ring-0" />
                                    <label className="text-[11px] text-(--muted) leading-[1.6]">
                                        I'm interested in piloting Inifore with my team
                                    </label>
                                </div>
                                <button
                                    type="submit"
                                    className="inline-flex w-full items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-[11px] font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110 disabled:opacity-50"
                                >
                                    Apply to become a design partner
                                </button>
                            </div>
                            <p className="mt-[12px] text-[10px] text-(--quiet)">
                                By submitting, you agree to be contacted about
                                Inifore. We never share your information.
                            </p>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
