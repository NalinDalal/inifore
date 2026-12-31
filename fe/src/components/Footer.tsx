import { Link } from "react-router-dom";

const CAL_LINK = "https://cal.com/nerdev";
const GITHUB_LINK = "https://github.com/inifore";

export default function Footer() {
    return (
        <footer
            className="mx-auto max-w-[1240px] border-t border-(--line) px-[34px] pb-[40px] text-[10px] text-(--quiet) max-[640px]:px-[18px] max-[640px]:pb-[32px]"
        >
            <div className="grid grid-cols-[1fr_1.2fr_1fr_1fr_1fr] gap-[52px] max-[900px]:grid-cols-2 max-[900px]:gap-[40px] max-[640px]:grid-cols-1 max-[640px]:gap-[32px]">
                <div className="flex flex-col gap-[16px]">
                    <Link
                        to="/"
                        className="inline-flex items-center gap-2.5 text-[15px] font-extrabold tracking-[-0.07em] text-(--text)"
                    >
                        <svg
                            width="16"
                            height="16"
                            viewBox="0 0 16 16"
                            fill="none"
                            xmlns="http://www.w3.org/2000/svg"
                            className="grid grid-cols-2 gap-[3px]"
                        >
                            <rect width="7" height="7" rx="1" className="block rounded-[1px] bg-current" />
                            <rect width="7" height="7" rx="1" className="block rounded-[1px] bg-current opacity-45" />
                            <rect width="7" height="7" rx="1" className="block rounded-[1px] bg-current opacity-70" />
                            <rect width="7" height="7" rx="1" className="block rounded-[1px] bg-current" />
                        </svg>
                        <span>inifore</span>
                    </Link>
                    <p className="font-mono text-[11px] leading-[1.7] text-(--muted) max-w-[260px]">
                        API change intelligence — understand how upstream API changes affect your code.
                    </p>
                </div>
                <div className="flex flex-col gap-[10px]">
                    <h3 className="font-mono text-[10px] font-semibold tracking-[0.1em] text-(--text) uppercase">Product</h3>
                    <ul className="flex flex-col gap-[8px] list-none m-0 p-0">
                        <li><Link to="/product" className="text-(--muted) hover:text-(--text)">Overview</Link></li>
                        <li><Link to="/how-it-works" className="text-(--muted) hover:text-(--text)">How it works</Link></li>
                        <li><Link to="/integrations" className="text-(--muted) hover:text-(--text)">Integrations</Link></li>
                        <li><Link to="/faq" className="text-(--muted) hover:text-(--text)">FAQ</Link></li>
                    </ul>
                </div>
                <div className="flex flex-col gap-[10px]">
                    <h3 className="font-mono text-[10px] font-semibold tracking-[0.1em] text-(--text) uppercase">Developers</h3>
                    <ul className="flex flex-col gap-[8px] list-none m-0 p-0">
                        <li><Link to="/documentation" className="text-(--muted) hover:text-(--text)">Documentation</Link></li>
                        <li><a href={GITHUB_LINK} target="_blank" rel="noopener noreferrer" className="text-(--muted) hover:text-(--text)">GitHub</a></li>
                        <li><Link to="/changelog" className="text-(--muted) hover:text-(--text)">Changelog</Link></li>
                    </ul>
                </div>
                <div className="flex flex-col gap-[10px]">
                    <h3 className="font-mono text-[10px] font-semibold tracking-[0.1em] text-(--text) uppercase">Company</h3>
                    <ul className="flex flex-col gap-[8px] list-none m-0 p-0">
                        <li><Link to="/about" className="text-(--muted) hover:text-(--text)">About</Link></li>
                        <li><a href="mailto:admin@nerdev.in" className="text-(--muted) hover:text-(--text)">Contact</a></li>
                    </ul>
                </div>
                <div className="flex flex-col gap-[10px]">
                    <h3 className="font-mono text-[10px] font-semibold tracking-[0.1em] text-(--text) uppercase">Legal</h3>
                    <ul className="flex flex-col gap-[8px] list-none m-0 p-0">
                        <li><Link to="/privacy" className="text-(--muted) hover:text-(--text)">Privacy</Link></li>
                        <li><Link to="/terms" className="text-(--muted) hover:text-(--text)">Terms</Link></li>
                        <li><Link to="/security" className="text-(--muted) hover:text-(--text)">Security</Link></li>
                    </ul>
                </div>
            </div>
            <div className="mt-[32px] border-t border-(--line) pt-[20px] flex items-center justify-between max-[640px]:flex-col max-[640px]:gap-[10px]">
                <span className="font-mono text-[10px] text-(--quiet)">© 2026 Inifore</span>
                <div className="flex items-center gap-[24px]">
                    <a href={CAL_LINK} target="_blank" rel="noopener noreferrer" className="font-mono text-[10px] text-(--muted) hover:text-(--text) flex items-center gap-2">
                        Schedule a meeting
                    </a>
                    <Link to="#" className="font-mono text-[10px] text-(--muted) hover:text-(--text)">Back to top ↑</Link>
                </div>
            </div>
        </footer>
    );
}
