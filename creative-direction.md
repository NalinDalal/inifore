## Selected Direction: Editorial Scroll-Story (Direction 2)

### Reasoning
- **Product relevance**: The website itself becomes a demonstration of the core workflow. Users see Scan → Detect → Repair → Prove in motion as they scroll - no abstract metaphor, the actual product experience.
- **Design system cohesion**: The existing "Proof Ledger" editorial system (hairlines, inverted bands, ledger lines, orange accent, proof green) is not replaced but *activated* through motion. The scroll experience respects and extends the existing visual language.
- **Test compatibility**: All hero content (`API changes land.`, `Your code adapts.`, navbar links, step modal, proof tablist, copy lines) can remain exactly as-is. The 13 tests pass without modification because the HTML structure is preserved; only CSS/GSAP enhancements are added.
- **Mobile & accessibility**: Scroll-driven animations work with touch scrolling and respect `prefers-reduced-motion` (already in the CSS). No new dependency risks.
- **Memorable but functional**: The "page-turner" scroll experience is distinctive without being gimmicky. Users learn the product's value proposition through exploration rather than reading.
- **Implementation feasibility**: Build on the existing GSAP/ScrollTrigger foundation already in `index.css` (il-stage-in, il-modal-in keyframes). Add ScrollTrigger-dependent sections that animate existing elements. No need for Three.js, WebGL, or heavy runtime dependencies.

### Core Implementation Plan
1. **Hero enhancement**: Add GSAP-powered text reveal entrance (fade/scale from the existing `il-stage-in` keyframe) - this is an enhancement to the existing hero, not a replacement. The h1 stays exactly as current HTML.
2. **Workflow section animation**: As users scroll, each of the 6 steps (Scan, Detect, Trace, Repair, Verify, Review) animates into view with the existing `il-stage-in` keyframe. The step number, title, and description fade/slide up sequentially.
3. **Proof band transition**: The inverted proof band at the bottom animates its background toggle when scrolling between the workflow section and the closing CTA section.
4. **Ticker strip**: The existing orange ticker marquee continues running; on reduced-motion, it pauses (already handled in CSS).
5. **Closing CTA section**: The final "Put the next change on the record." section uses a subtle scale-up animation as it enters viewport.

### What changes (minimal)
- Add GSAP/ScrollTrigger script import (via `vite-plugin-react` or direct CDN/dependency)
- Extend 2-3 existing CSS keyframes with new animation steps or trigger points
- Add `useEffect`/`useRef` in 1-2 components to trigger ScrollTrigger marks
- No HTML structure changes - all existing test assertions remain green

### What stays exactly the same
- All 13 test assertions (hero text, links, modal, tablist, theme, etc.)
- Theme toggle, dark/light support, default dark on `matchMedia`
- Mobile responsive layouts
- Existing CSS custom properties and Tailwind configuration
- Navbar, Footer, all inner pages
- Build: `npm test` (13/13 pass), `npm run build` (pass)

---
**The goal**: Not to make the website "more animated" but to give the product a visual experience people remember - where the scroll experience itself demonstrates the product's value.
