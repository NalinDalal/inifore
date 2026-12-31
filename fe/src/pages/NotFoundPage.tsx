import { Link } from "react-router-dom";

export default function NotFoundPage() {
    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px] flex flex-col items-center justify-center">
            <div className="text-center px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="text-[clamp(64px,15vw,120px)] font-mono font-bold text-(--blue) mb-[16px]">404</div>
                <h1 className="mb-[16px] text-[clamp(24px,4vw,32px)] tracking-[-0.04em] text-(--text)">Page not found</h1>
                <p className="max-w-[320px] mx-auto mb-[32px] text-[13px] leading-[1.85] text-(--muted)">
                    The page you're looking for doesn't exist. It may have moved
                    or never existed in the first place.
                </p>
                <div className="flex flex-col gap-[12px] max-[640px]:flex-col items-center justify-center">
                    <Link to="/" className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] bg-(--blue) px-[24px] text-xs font-extrabold text-white transition-[transform,background] hover:-translate-y-0.5 hover:brightness-110">
                        Go to homepage
                    </Link>
                    <Link to="/product" className="inline-flex h-[46px] items-center justify-center gap-3 rounded-[5px] border border-(--line) px-[24px] text-xs font-extrabold text-(--text) transition-all hover:bg-(--surface2)">
                        See the product
                    </Link>
                </div>
            </div>
        </div>
    );
}
