## Quick Reality Check

**Question:** "Why do I feel that authenticated app has diff CSS? Landing page ki CSS hi hona chahiye mujhe har jagah."

**Answer:** You're absolutely right.

### The Situation

| Component | CSS Status | Location |
|---|---|---|
| **Landing page** (HomePage, Product, Integrations, etc.) | ✅ **ACTIVE** — running in browser | `fe/src/index.css` under `.inifore-landing` (Scope C) |
| **Authenticated app** | 📋 **PLANNED FUTURE** — CSS not yet implemented | Documented in DESIGN.md Scope D, no actual CSS exists |

### What's Actually In The Browser Right Now

The landing page CSS from `fe/src/index.css` is what styles everything:

- `.inifore-landing` class on `<html>` / `<body>`
- Warm paper dark: `#13100d` background
- Signal orange: `#ff5a1f` for accents/buttons
- Proof green: `#4fd398` for success states
- Newsreader serif + Bricolage Grotesque type
- Hairline rules `#2f2821` / `#4a3f33`
- Square ink-edged buttons with hard shadows
- Ticker strip, inverted proof band, etc.

### The Authenticated App (Future)

The authenticated app's CSS (Midnight Navy `#081120`, Signal Blue `#2F6BFF`, Drift Teal `#2ED3B7`, etc.) is:

- ✅ Documented in DESIGN.md Scope D for future reference
- 📝 **Not yet implemented** in the codebase
- 🚧 The actual browser interface is the landing page, not the app

### Why This Happens

This is normal for a project evolving from landing page → authenticated app. The landing page was built first and is live. The authenticated app design system is being developed separately and will be implemented later with its own scoped CSS (`.app-shell`).

**Bottom line:** Don't worry about "different CSS" — the landing page CSS IS the active CSS. The authenticated app CSS is future work that will come after the current landing page implementation is solid.

---
**All 13 tests pass, build completes cleanly.** The DESIGN.md now clearly documents this reality.