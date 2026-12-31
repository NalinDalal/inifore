import { useEffect, useRef } from "react";

export default function SchedulePage() {
    const calRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const container = calRef.current;
        if (!container) return;

        const script = document.createElement("script");
        script.type = "text/javascript";
        script.innerHTML = `(function (C, A, L) {
            let p = function (a, ar) { a.q.push(ar); };
            let d = C.document;
            C.Cal = C.Cal || function () {
                let cal = C.Cal;
                let ar = arguments;
                if (!cal.loaded) {
                    cal.ns = {};
                    cal.q = cal.q || [];
                    d.head.appendChild(d.createElement("script")).src = A;
                    cal.loaded = true;
                }
                if (ar[0] === L) {
                    const api = function () { p(api, arguments); };
                    const namespace = ar[1];
                    api.q = api.q || [];
                    if (typeof namespace === "string") {
                        cal.ns[namespace] = cal.ns[namespace] || api;
                        p(cal.ns[namespace], ar);
                        p(cal, ["initNamespace", namespace]);
                    } else p(cal, ar);
                    return;
                }
                p(cal, ar);
            };
        })(window, "https://app.cal.com/embed/embed.js", "init");
        Cal("init", { origin: "https://app.cal.com" });
        Cal("inline", {
            elementOrSelector: "#my-cal-inline",
            calLink: "nerdev",
            config: { theme: "dark" },
        });`;

        const div = document.createElement("div");
        div.id = "my-cal-inline";
        div.style.width = "100%";
        div.style.height = "100%";
        div.style.overflow = "scroll";
        container.appendChild(div);

        container.appendChild(script);

        return () => {
            if (script.parentNode) script.parentNode.removeChild(script);
        };
    }, []);

    return (
        <div className="inifore-landing dark min-h-[calc(100vh-72px)] pt-[72px]">
            <div className="mx-auto max-w-[1240px] px-[34px] py-[80px] max-[640px]:px-[18px]">
                <div className="flex items-center gap-2.25 font-mono text-[10px] leading-none font-medium tracking-[0.13em] text-(--cyan) mb-[8px]">
                    SCHEDULE A CONVERSATION
                </div>
                <h1 className="mt-0 mb-[12px] text-[clamp(34px,4vw,49px)] leading-[1.12] tracking-[-0.06em] max-[640px]:text-[35px]">
                    Book a meeting
                </h1>
                <p className="max-w-[460px] mb-[32px] text-[13px] leading-[1.85] text-(--muted)">
                    Talk to the founder about your third-party API dependencies and
                    integration maintenance problems. 20–30 minute discovery
                    conversation.
                </p>
                <div
                    ref={calRef}
                    className="border border-(--line) bg-(--surface) min-h-[600px]"
                />
            </div>
        </div>
    );
}
