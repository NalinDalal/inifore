import { Link } from "react-router-dom";

const CAL_LINK = "https://cal.com/nerdev";
const GITHUB_LINK = "https://github.com/inifore";

const logoMark = (
    <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden
    >
        <rect width="8" height="8" className="fill-current" />
        <rect x="12" width="8" height="8" className="fill-current opacity-40" />
        <rect y="12" width="8" height="8" className="fill-current opacity-70" />
        <rect
            x="12"
            y="12"
            width="8"
            height="8"
            style={{ fill: "var(--accent)" }}
        />
    </svg>
);

const columns: Array<{
    title: string;
    links: Array<{ label: string; to?: string; href?: string }>;
}> = [
    {
        title: "Product",
        links: [
            { label: "Home", to: "/" },
            { label: "Product", to: "/product" },
            { label: "How it works", to: "/how-it-works" },
            { label: "Integrations", to: "/integrations" },
            { label: "Pricing", to: "/pricing" },
            { label: "FAQ", to: "/faq" },
        ],
    },
    {
        title: "Developers",
        links: [
            { label: "Documentation", to: "/documentation" },
            { label: "GitHub", href: GITHUB_LINK },
            { label: "Changelog", to: "/changelog" },
        ],
    },
    {
        title: "Company",
        links: [
            { label: "About", to: "/about" },
            { label: "Contact", href: "mailto:admin@nerdev.in" },
        ],
    },
    {
        title: "Legal",
        links: [
            { label: "Privacy", to: "/privacy" },
            { label: "Terms", to: "/terms" },
            { label: "Security", to: "/security" },
        ],
    },
];

export default function Footer() {
    return (
        <footer className="border-t border-(--line)">
            <div className="il-wrap pt-14 pb-8 sm:pt-16">
                <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] gap-10 max-[560px]:grid-cols-1 max-[560px]:gap-8 max-[960px]:grid-cols-2">
                    <div className="flex flex-col gap-4">
                        <Link
                            to="/"
                            className="inline-flex w-fit items-center gap-2.5 text-[18px] font-bold tracking-[-0.05em] text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                            aria-label="Inifore home"
                        >
                            {logoMark}
                            <span>inifore</span>
                        </Link>
                        <p className="m-0 max-w-[250px] text-[13px] leading-[1.7] text-(--muted)">
                            API change intelligence. Understand how upstream API
                            changes affect your code.
                        </p>
                        <span className="font-mono text-[9px] tracking-[0.12em] text-(--quiet) uppercase">
                            Draft PRs only · No auto-merge
                        </span>
                    </div>
                    {columns.map((column) => (
                        <div key={column.title} className="flex flex-col gap-3">
                            <h3 className="m-0 font-mono text-[9.5px] font-medium tracking-[0.14em] text-(--quiet) uppercase">
                                {column.title}
                            </h3>
                            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                                {column.links.map((link) => (
                                    <li key={link.label}>
                                        {link.to ? (
                                            <Link
                                                to={link.to}
                                                className="text-[13px] text-(--muted) transition-colors hover:text-(--accent-text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                                            >
                                                {link.label}
                                            </Link>
                                        ) : (
                                            <a
                                                href={link.href}
                                                target={
                                                    link.href?.startsWith(
                                                        "http",
                                                    )
                                                        ? "_blank"
                                                        : undefined
                                                }
                                                rel={
                                                    link.href?.startsWith(
                                                        "http",
                                                    )
                                                        ? "noopener noreferrer"
                                                        : undefined
                                                }
                                                className="text-[13px] text-(--muted) transition-colors hover:text-(--accent-text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                                            >
                                                {link.label}
                                            </a>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>

                <div
                    aria-hidden
                    className="mt-14 overflow-hidden border-t border-(--line) pt-3"
                >
                    <svg
                        viewBox="0 0 1000 220"
                        className="block h-auto w-full"
                        preserveAspectRatio="xMinYMid meet"
                    >
                        <defs>
                            <pattern
                                id="pixel-fill"
                                width="9"
                                height="9"
                                patternUnits="userSpaceOnUse"
                            >
                                <rect width="6" height="6" fill="#F4EEE3" />
                            </pattern>

                            <mask id="word-mask">
                                <rect width="1000" height="220" fill="black" />
                                <text
                                    x="0"
                                    y="175"
                                    fontSize="190"
                                    fontWeight="700"
                                    fontFamily="Arial, sans-serif"
                                    letterSpacing="-9"
                                    fill="white"
                                >
                                    inifore
                                </text>
                            </mask>
                        </defs>

                        <rect
                            width="1000"
                            height="220"
                            fill="url(#pixel-fill)"
                            mask="url(#word-mask)"
                        />
                    </svg>
                </div>

                <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t border-(--line) pt-5 font-mono text-[9.5px] tracking-[0.08em] text-(--quiet) uppercase">
                    <span>© {new Date().getFullYear()} Inifore</span>
                    <div className="flex flex-wrap items-center gap-6">
                        <a
                            href={CAL_LINK}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="transition-colors hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                        >
                            Schedule a conversation
                        </a>
                        <button
                            type="button"
                            onClick={() =>
                                window.scrollTo({ top: 0, behavior: "smooth" })
                            }
                            className="tracking-[0.08em] uppercase transition-colors hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                        >
                            Back to top ↑
                        </button>
                    </div>
                </div>
            </div>
        </footer>
    );
}
