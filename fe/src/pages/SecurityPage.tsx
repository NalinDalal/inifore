export default function SecurityPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    COMPANY / SECURITY
                </div>
                <h1 className="mt-0 mb-[22px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Security and privacy
                </h1>
                <p className="max-w-[560px] mb-[56px] text-[13px] leading-[1.85] text-(--muted)">
                    Inifore may need access to your source code to understand
                    API usage. Here is how we handle that access.
                </p>

                <div className="grid grid-cols-1 gap-[40px] max-[900px]:grid-cols-2">
                    <div className="space-y-[24px]">
                        <div className="border border-(--line) bg-(--surface) p-[24px]">
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                REPOSITORY ACCESS
                            </div>
                            <p className="text-[12px] leading-[1.7] text-(--muted)">
                                Inifore connects to your GitHub repository with
                                read-only access. We read source files to map
                                API usage and open draft pull requests. We do
                                not write to your default branch without your
                                explicit approval.
                            </p>
                        </div>
                        <div className="border border-(--line) bg-(--surface) p-[24px]">
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                DATA HANDLING
                            </div>
                            <p className="text-[12px] leading-[1.7] text-(--muted)">
                                Source code is processed to identify affected
                                call sites and generate fixes. We do not claim
                                encryption certifications or compliance
                                frameworks without evidence. Data retention
                                and deletion policies are published on request.
                            </p>
                        </div>
                        <div className="border border-(--line) bg-(--surface) p-[24px]">
                            <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[12px]">
                                PERMISSIONS
                            </div>
                            <p className="text-[12px] leading-[1.7] text-(--muted)">
                                You control which repositories Inifore can
                                access. Access can be revoked at any time
                                through your GitHub application settings.
                            </p>
                        </div>
                    </div>

                    <div className="border border-(--line) bg-(--surface) p-[32px]">
                        <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[20px]">
                            CONTACT
                        </div>
                        <p className="text-[12px] leading-[1.7] text-(--muted) mb-[20px]">
                            Security questions or vulnerability reports:
                            <br />
                            <a href="mailto:admin@nerdev.in" className="text-(--text) hover:text-(--cyan) font-mono">admin@nerdev.in</a>
                        </p>
                        <div className="mt-[24px] pt-[16px] border-t border-(--line) text-[11px] text-(--quiet)">
                            <p><strong>Responsible disclosure:</strong> Please report security concerns to admin@nerdev.in. We will acknowledge receipt and work with you on resolution.</p>
                            <p><strong>Data deletion:</strong> You can request deletion of your data at any time.</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
