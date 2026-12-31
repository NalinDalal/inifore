import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
    Menu as MenuIcon,
    X as XIcon,
    Calendar as CalendarIcon,
    ArrowUpRight as ArrowUpRightIcon,
} from "lucide-react";

const CAL_LINK = "https://cal.com/nerdev";

const logoMarkFull = (
    <svg
        width="21"
        height="21"
        viewBox="0 0 21 21"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="grid grid-cols-2 gap-[3px]"
    >
        <rect
            width="7"
            height="7"
            rx="1"
            className="block rounded-[1px] bg-current"
        />
        <rect
            width="7"
            height="7"
            rx="1"
            className="block rounded-[1px] bg-current opacity-45"
        />
        <rect
            width="7"
            height="7"
            rx="1"
            className="block rounded-[1px] bg-current opacity-70"
        />
        <rect
            width="7"
            height="7"
            rx="1"
            className="block rounded-[1px] bg-current"
        />
    </svg>
);

export default function Navbar() {
    const [mobileOpen, setMobileOpen] = useState(false);
    const location = useLocation();

    const navLinks = [
        { href: "/", label: "Home" },
        { href: "/product", label: "Product" },
        { href: "/how-it-works", label: "How it works" },
        { href: "/integrations", label: "Integrations" },
        { href: "/documentation", label: "Documentation" },
        { href: "/pricing", label: "Pricing" },
        { href: "/faq", label: "FAQ" },
        { href: "/about", label: "About" },
    ];

    const isActive = (href: string) =>
        location.pathname === href ||
        (href !== "/" && location.pathname.startsWith(href));

    return (
        <nav
            className="sticky top-0 z-40 mx-auto flex h-[72px] max-w-[1240px] items-center justify-between border-b border-(--line) bg-[color-mix(in_srgb,var(--bg)_80%,transparent)] px-[34px] backdrop-blur max-[640px]:h-[62px] max-[640px]:px-[18px]"
            aria-label="Main navigation"
        >
            <div className="flex items-center gap-[15px]">
                <Link
                    to="/"
                    className="inline-flex items-center gap-2.5 text-[15px] font-extrabold tracking-[-0.07em] text-(--text)"
                    aria-label="Inifore home"
                >
                    {logoMarkFull}
                    <span>inifore</span>
                </Link>
            </div>

            <div className="hidden items-center gap-[29px] text-xs font-semibold text-(--muted) md:flex">
                {navLinks.map((link) => (
                    <Link
                        key={link.href}
                        to={link.href}
                        className={`hover:text-(--text) ${
                            isActive(link.href) ? "text-(--text)" : ""
                        }`}
                    >
                        {link.label}
                    </Link>
                ))}
            </div>

            <div className="flex items-center gap-[15px] max-[640px]:gap-2.25">
                <button
                    onClick={() => setMobileOpen(true)}
                    aria-label="Open menu"
                    className="grid h-8 w-8 place-items-center rounded-full border border-(--line) text-(--muted) focus-visible:ring-2 focus-visible:ring-(--cyan) focus-visible:ring-offset-2 focus-visible:ring-offset-(--bg) focus-visible:outline-none md:hidden"
                >
                    <MenuIcon size={17} />
                </button>
                <Link
                    to="https://cal.com/nerdev"
                    className="inline-flex h-[35px] items-center justify-center gap-3 rounded-[5px] border border-(--line) px-[13px] text-[11px] font-extrabold text-(--text) transition-all hover:bg-(--surface2)"
                >
                    <CalendarIcon size={15} />
                    Schedule
                </Link>
            </div>

            {mobileOpen && (
                <div
                    className="fixed inset-0 z-[100] grid place-items-center bg-[#030712b8] p-5 backdrop-blur-[5px]"
                    onClick={() => setMobileOpen(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        className="relative w-[min(510px,100%)] animate-[il-modal-in_0.18s_ease-out] border border-(--line) bg-(--surface) p-[34px] outline-none max-[640px]:p-6"
                    >
                        <button
                            onClick={() => setMobileOpen(false)}
                            aria-label="Close menu"
                            className="absolute top-[17px] right-[17px] grid h-8 w-8 place-items-center border border-(--line) text-(--muted)"
                        >
                            <XIcon size={18} />
                        </button>
                        <div className="mt-10 flex flex-col gap-8">
                            <div className="flex items-center gap-2.5 text-[15px] font-extrabold tracking-[-0.07em] text-(--text)">
                                {logoMarkFull}
                                <span>inifore</span>
                            </div>
                            {navLinks.map((link) => (
                                <Link
                                    key={link.href}
                                    to={link.href}
                                    onClick={() => setMobileOpen(false)}
                                    className={`block py-4 text-[15px] font-semibold ${
                                        isActive(link.href)
                                            ? "text-(--text)"
                                            : "text-(--muted)"
                                    } hover:text-(--text) border-b border-transparent hover:border-(--line) pb-[4px]`}
                                >
                                    {link.label}
                                </Link>
                            ))}
                            <a
                                href={CAL_LINK}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => setMobileOpen(false)}
                                className="block flex items-center gap-2 border-b border-transparent py-4 pb-[4px] text-[15px] font-semibold text-(--blue) hover:border-(--line) hover:text-(--blue)"
                            >
                                <CalendarIcon size={15} />
                                Schedule a conversation the';dfnf fucking
                                <ArrowUpRightIcon size={14} />
                            </a>
                        </div>
                    </div>
                </div>
            )}
        </nav>
    );
}
