export default function PrivacyPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[800px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    LEGAL / PRIVACY
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Privacy Policy
                </h1>
                <p className="text-[12px] leading-[1.7] text-(--muted) mb-[40px]">
                    Effective date: December 31, 2026
                </p>
                <div className="prose-inifore text-[12px] leading-[1.8] text-(--muted) max-w-none">
                    <p>Inifore ("we", "us", "our") operates inifore.dev. This Privacy Policy explains how we collect, use, and protect your personal information when you use our website or services.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">1. Information we collect</h3>
                    <p>We collect information you provide directly, such as your name, work email, company, and role when you submit a design-partner application, contact form, or schedule a meeting through Cal.com.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">2. How we use your information</h3>
                    <p>We use your information to respond to your inquiries, schedule conversations, evaluate design-partner applications, and communicate about Inifore. We do not sell your personal data.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">3. Repository access</h3>
                    <p>With your permission, Inifore connects to your GitHub repository with read-only access to map API usage and propose fixes. You can revoke access at any time through your GitHub settings.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">4. Data retention</h3>
                    <p>We retain personal information only as long as necessary to fulfil the purposes described in this policy. You may request deletion at any time by contacting admin@nerdev.in.</p>
                    <h3 className="mt-[24px] mb-[8px] text-[13px] text-(--text)">5. Contact</h3>
                    <p>Questions about this policy: <a href="mailto:admin@nerdev.in" className="text-(--text) hover:text-(--cyan)">admin@nerdev.in</a></p>
                </div>
            </div>
        </div>
    );
}
