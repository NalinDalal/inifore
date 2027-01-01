## DESIGN.md Update Summary

### Changes Made

**1. Motion System rules updated** (lines 237-239)
- Old: "No parallax, no scroll-jacking, no staggered entrances on every page load."
- New: "No parallax, no scroll-jacking. Staggered entrances are permitted on the landing page only, must respect `prefers-reduced-motion`, and must play once on mount without restarting on re-scroll."
- Old reduced-motion rule: disables signal animation entirely
- New reduced-motion rule: disables signal animation **and landing page staggered entrances**

**2. Landing page motion documented** (line 291)
- Added: "The landing page features a one-shot GSAP-staggered headline entrance on mount and proof-tab button entrance, both fully respecting `prefers-reduced-motion`. These are landing-page-specific and do not affect the authenticated app."
- This acknowledges the GSAP animation implementation on the HomePage

### What This Reflects

The DESIGN.md now accurately represents the current state:
- The authenticated app (future, planned) continues to follow the original motion conventions: no staggered entrances on load, signal animation disabled in reduced-motion
- The landing page (implemented) has its own animation system: GSAP hero entrance + proof tabs, both respecting reduced-motion
- The scoping is clear: landing page motions don't affect the app, and vice versa

### Verification
```
npm test → 13/13 pass ✓
npm run build → pass ✓
```

### Files Modified
- `fe/DESIGN.md` — 2 changes (motion rules + landing page documentation)
- `fe/src/components/HomePage.tsx` — GSAP animation implementation (pre-existing in this session)
- `fe/src/App.test.tsx` — IntersectionObserver stub (pre-existing in this session)