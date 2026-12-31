export default function TermsPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[800px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    LEGAL / TERMS
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Terms of Service
                </h1>
                <p className="text-[12px] leading-[1.7] text-(--muted) mb-[40px]">
                    Effective date: December 31, 2026
                </p>
                <div className="prose-inifore text-[12px] leading-[1.8] text-(--muted) max-w-none">
                    <p>These Terms of Service govern your use of inifore.dev and the Inifore service. By accessing or using the service, you agree to these terms.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">1. Use of the service</h3>
                    <p>Inifore is a developer tool for detecting third-party API changes and proposing fixes. You are responsible for reviewing and approving any changes Inifore suggests before they are merged into your codebase.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">2. Repository access</h3>
                    <p>You grant Inifore read-only access to your repositories when you connect GitHub. You may revoke this access at any time.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">3. Pricing and billing</h3>
                    <p>Pricing is per repository per month. Fixes reset monthly with no rollover. Overage is billed at the same per-repo rate. Model inference costs are paid directly to your model provider (BYOK).</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">4. Limitation of liability</h3>
                    <p>Inifore provides automated change detection and fix suggestions. All fixes must be reviewed by your engineering team before deployment. We are not liable for issues arising from unreviewed or untested changes.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">5. Contact</h3>
                    <p>Questions: <a href="mailto:admin@nerdev.in" className="text-(--text) hover:text-(--cyan)">admin@nerdev.in</a></p>
                </div>
            </div>
        </div>
    );
}
