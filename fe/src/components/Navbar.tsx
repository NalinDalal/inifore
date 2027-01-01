import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
    Menu as MenuIcon,
    X as XIcon,
    Sun,
    Moon,
    ArrowUpRight,
} from "lucide-react";

const CAL_LINK = "https://cal.com/nerdev";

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
        <rect
            x="12"
            width="8"
            height="8"
            className="fill-current opacity-40"
        />
        <rect
            y="12"
            width="8"
            height="8"
            className="fill-current opacity-70"
        />
        <rect
            x="12"
            y="12"
            width="8"
            height="8"
            style={{ fill: "var(--accent)" }}
        />
    </svg>
);

const navLinks = [
    { href: "/product", label: "Product" },
    { href: "/how-it-works", label: "How it works" },
    { href: "/integrations", label: "Integrations" },
    { href: "/pricing", label: "Pricing" },
    { href: "/faq", label: "FAQ" },
    { href: "/about", label: "About" },
];

type NavbarProps = {
    theme?: "dark" | "light";
    onToggleTheme?: () => void;
};

export default function Navbar({ theme, onToggleTheme }: NavbarProps) {
    const [mobileOpen, setMobileOpen] = useState(false);
    const location = useLocation();

    const isActive = (href: string) =>
        location.pathname === href ||
        (href !== "/" && location.pathname.startsWith(href));

    return (
        <nav
            className="sticky top-0 z-40 border-b border-(--line) bg-[color-mix(in_srgb,var(--bg)_90%,transparent)] backdrop-blur-md"
            aria-label="Main navigation"
        >
            <div className="il-wrap flex h-[64px] items-center justify-between gap-4">
                <Link
                    to="/"
                    className="inline-flex shrink-0 items-center gap-2.5 text-[18px] font-bold tracking-[-0.05em] text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                    aria-label="Home"
                >
                    {logoMark}
                    <span>inifore</span>
                </Link>

                <div className="hidden items-center gap-6 font-mono text-[10.5px] font-medium tracking-[0.1em] text-(--muted) uppercase lg:flex">
                    {navLinks.map((link) => (
                        <Link
                            key={link.href}
                            to={link.href}
                            className={`relative py-1 transition-colors hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none ${
                                isActive(link.href) ? "text-(--text)" : ""
                            }`}
                        >
                            {link.label}
                            {isActive(link.href) && (
                                <span
                                    aria-hidden
                                    className="absolute -bottom-[2px] left-0 h-[2px] w-full bg-(--accent)"
                                />
                            )}
                        </Link>
                    ))}
                </div>

                <div className="flex items-center gap-2">
                    {onToggleTheme && (
                        <button
                            type="button"
                            onClick={onToggleTheme}
                            aria-label="Toggle colour theme"
                            aria-pressed={theme === "dark"}
                            className="grid h-9 w-9 place-items-center border border-(--line-strong) text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                        >
                            {theme === "dark" ? (
                                <Sun size={15} />
                            ) : (
                                <Moon size={15} />
                            )}
                        </button>
                    )}
                    <a
                        href={CAL_LINK}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Schedule a conversation"
                        className="hidden h-9 items-center gap-1.5 bg-(--accent) px-3.5 font-mono text-[10px] font-medium tracking-[0.08em] text-(--accent-ink) uppercase transition-[filter] hover:brightness-105 focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg) focus-visible:outline-none sm:inline-flex"
                    >
                        Schedule
                        <ArrowUpRight size={13} />
                    </a>
                    <button
                        type="button"
                        onClick={() => setMobileOpen(true)}
                        aria-label="Open menu"
                        className="grid h-9 w-9 place-items-center border border-(--line-strong) text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none lg:hidden"
                    >
                        <MenuIcon size={16} />
                    </button>
                </div>
            </div>

            {mobileOpen && (
                <div
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0d0a08cc] p-5 backdrop-blur-[3px]"
                    onClick={() => setMobileOpen(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Navigation menu"
                        onClick={(event) => event.stopPropagation()}
                        className="il-pop-shadow relative w-[min(440px,100%)] border border-(--line-strong) bg-(--surface) p-6"
                    >
                        <div className="flex items-center justify-between border-b border-(--line) pb-4">
                            <div className="flex items-center gap-2.5 text-[17px] font-bold tracking-[-0.05em] text-(--text)">
                                {logoMark}
                                <span>inifore</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setMobileOpen(false)}
                                aria-label="Close menu"
                                className="grid h-8 w-8 place-items-center border border-(--line-strong) text-(--muted) transition-colors hover:border-(--accent) hover:text-(--text) focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:outline-none"
                            >
                                <XIcon size={16} />
                            </button>
                        </div>
                        <div className="mt-4 flex flex-col">
                            {navLinks.map((link, index) => (
                                <Link
                                    key={link.href}
                                    to={link.href}
                                    onClick={() => setMobileOpen(false)}
                                    className={`flex items-baseline gap-3 border-b border-(--line) py-3.5 font-display text-[22px] font-medium tracking-[-0.03em] transition-colors ${
                                        isActive(link.href)
                                            ? "text-(--accent-text)"
                                            : "text-(--text) hover:text-(--accent-text)"
                                    }`}
                                >
                                    <span className="font-mono text-[9.5px] tracking-[0.08em] text-(--quiet)">
                                        0{index + 1}
                                    </span>
                                    {link.label}
                                </Link>
                            ))}
                            <a
                                href={CAL_LINK}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => setMobileOpen(false)}
                                className="il-btn-primary mt-5 w-full"
                            >
                                Schedule a conversation
                                <ArrowUpRight size={15} />
                            </a>
                        </div>
                    </div>
                </div>
            )}
        </nav>
    );
}
