import { Link } from "react-router-dom";

export default function FAQPage() {
    const faqs = [
        {
            q: "What is Inifore?",
            a: "Inifore helps engineering teams understand how changes in third-party APIs affect their code. It detects API changes, identifies potentially affected code, and helps developers address the resulting compatibility issues.",
        },
        {
            q: "Why do I need Inifore if API providers publish changelogs?",
            a: "Changelogs tell you what a provider changed. They usually don't tell you whether your application depends on the changed functionality. Inifore connects API changes to your actual codebase, so developers understand which changes matter to them.",
        },
        {
            q: "Don't API providers maintain backward compatibility?",
            a: "Many providers make efforts to maintain backward compatibility, but APIs still evolve. Changes can include deprecated fields, removed endpoints, modified response structures, changed parameters, and version retirements. Even a technically non-breaking change can affect applications that rely on particular API behavior.",
        },
        {
            q: "How does Inifore detect API changes?",
            a: "Inifore monitors changes in the APIs your application depends on and compares newer API definitions or versions against previous ones. The goal is to identify what changed and whether that change could affect your integration.",
        },
        {
            q: "How does Inifore know whether a change affects my application?",
            a: "Inifore examines how your code interacts with the API and correlates those usages with detected changes. Rather than simply reporting that an API changed, it aims to identify the relevant parts of your codebase.",
        },
        {
            q: "Does Inifore detect only breaking changes?",
            a: "No. Changes can be breaking, potentially impactful, or non-breaking. Understanding the context of a change matters more than simply counting API changes. Inifore helps you distinguish changes that require attention from those that don't.",
        },
        {
            q: "Does Inifore automatically fix broken integrations?",
            a: "Inifore goes beyond detection by helping developers address affected code and proposing fixes through pull requests. Developers retain control over reviewing and merging changes.",
        },
        {
            q: "Will Inifore modify my code without permission?",
            a: "No. Proposed changes remain reviewable by your engineering team. You control whether fixes are accepted and merged.",
        },
        {
            q: "Does Inifore replace integration tests?",
            a: "No. Integration tests remain important for verifying application behavior. Inifore addresses a different part of the problem: identifying upstream API changes and understanding their potential impact before they become production issues.",
        },
        {
            q: "Which API providers does Inifore support?",
            a: "Inifore is focused on third-party APIs that engineering teams depend on. Provider compatibility depends on the integrations currently supported.",
        },
        {
            q: "Does Inifore work with private repositories?",
            a: "Inifore needs access to the relevant source code to understand API usage. Repository support and access permissions depend on the available integrations.",
        },
        {
            q: "Is Inifore suitable for small teams?",
            a: "Yes. API dependencies aren't exclusive to large engineering organizations. Even a small team can have critical dependencies on payment providers, authentication services, communication platforms, and other external APIs.",
        },
        {
            q: "Is inference cost included?",
            a: "Currently you bring your own model key (BYOK) and pay your model provider directly. A fully hosted version where we cover inference cost is coming once we have usage data.",
        },
    ];

    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    FAQ
                </div>
                <h1 className="mt-0 mb-[12px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Questions engineering teams ask
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    Real answers about API drift, detection, fixes, trust, and
                    adoption — before you install or agree to a design partnership.
                </p>

                <div className="space-y-[12px]">
                    {faqs.map((item, idx) => (
                        <div key={idx} className="border border-(--line) bg-(--surface) overflow-hidden">
                            <button
                                className="w-full flex items-center justify-between border-b border-(--line) last:border-0 px-[20px] py-[16px] text-left bg-transparent hover:bg-(--surface2) transition-colors"
                                onClick={() => {}}
                            >
                                <span className="text-[12px] font-semibold text-(--text)">{item.q}</span>
                            </button>
                            <div className="px-[20px] pb-[16px] pt-[1] text-[12px] leading-[1.7] text-(--muted) overflow-hidden max-h-[0] transition-all duration-[300ms]">
                                {item.a}
                            </div>
                        </div>
                    ))}
                </div>

                <div className="mt-[64px] border-t border-(--line) pt-[40px] text-center max-w-[560px] mx-auto">
                    <p className="mb-[24px] text-[13px] leading-[1.85] text-(--muted)">
                        Still have a question? Talk to us directly.
                    </p>
                    <a
                        href="mailto:admin@nerdev.in"
                        className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110"
                    >
                        admin@nerdev.in
                    </a>
                    <p className="mt-[16px] text-[11px] text-(--quiet)">
                        Or schedule a 20-minute discovery conversation.
                    </p>
                    <a
                        href="https://cal.com/nerdev"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block mt-[8px] text-[11px] font-semibold text-(--cyan) hover:text-(--cyan) flex items-center gap-2"
                    >
                        Schedule via Cal.com
                    </a>
                </div>
            </div>
        </div>
    );
}
