# Inifore — Authenticated Application Design System

<!-- impeccable:design-schema 1 -->

## Product Surface

The authenticated application is **Operate** mode. The visitor completes a task: understand what a provider change did to their code, and get a trustworthy repair. Scanability, density, and precise technical presentation outrank expression. Brand lives in precise details.

**Status of this design system:** The colour, layout, component, and motion tokens defined in this document describe the **Inifore interface**. They are locked design decisions. The interface is implemented on the landing page and will be carried forward into the authenticated app.

## Visual Identity

The entire Inifore system — both landing page and authenticated application — uses a single, unified visual identity: the "Proof Ledger" editorial broadsheet style.

### Colour Palette (One System — Used Everywhere)

Warm paper dark / warm ink dark editorial system, consistent across all pages:

| Token           | Value     | Role                                                                           |
| --------------- | --------- | ------------------------------------------------------------------------------ |
| `--bg`          | `#13100d` | Page background (warm paper dark)                                              |
| `--surface`     | `#1a1612` | Surface panel/section bg                                                       |
| `--surface2`    | `#221d18` | Secondary surface                                                              |
| `--line`        | `#2f2821` | Hairline rules, dividers                                                       |
| `--line-strong` | `#4a3f33` | Stronger borders, active states                                                |
| `--text`        | `#f4eee3` | Primary text (readable on dark bg)                                             |
| `--muted`       | `#b9ae9c` | Subsidiary text, meta info                                                     |
| `--quiet`       | `#857968` | Upper-case labels, minor text                                                  |
| `--accent`      | `#ff5a1f` | Signal orange — primary actions, links, button borders, ticker, shadow accents |
| `--accent-ink`  | `#17120e` | Text on accent backgrounds                                                     |
| `--accent-text` | `#ff7c4d` | Lighter accent — on `Your code adapts.` span                                   |
| `--ok`          | `#4fd398` | Proof green — success, conformance gates                                       |
| `--warn`        | `#e9a83f` | Warning / drift / potentially impactful                                        |
| `--danger`      | `#ff7a70` | Danger / breaking changes / not proven                                         |

This one palette is used on **every page** — landing page and authenticated app alike. No separate "app palette" and "landing page palette." One system, everywhere.

## Layout

The authenticated application follows the same broadsheet rhythm as the landing page:

- `.il-wrap`: max-width 1240px, margin-inline auto, padding-inline 32px, border-inline 1px solid var(--line)
- `.il-section`: padding-block: 96px (desktop), 64px (mobile max-720px)
- Grid columns: `.il-wrap` children use `grid-cols-[36px_1fr]` (desktop), stack on mobile
- Mobile: `.il-wrap` padding-inline: 20px, border-inline: 0
- No cards by default; sections use hairline rules (`--line`) for separation
- Consistent vertical rhythm with 96px section spacing

## Typography

**Font family (one system):**

- `font-family: var(--font-sans)` = **Inter Variable** (sans-serif, responsive UI text)
- `font-family: var(--font-display)` = **Bricolage Grotesque Variable** (display, headlines)
- `font-family: var(--font-serif)` = **Newsreader Variable**, italic, weight 430 (serif, editorial type)
- `font-family: var(--font-mono)` = **IBM Plex Mono** (monospace, code, file paths)

**Type scale (one system, used everywhere):**

| Role              | Size                             | Weight | Line H | Tracking    |
| ----------------- | -------------------------------- | ------ | ------ | ----------- |
| Hero headline     | `clamp(44px, 8vw, 114px)`        | 600    | 0.93   | `-0.055em`  |
| Section heading   | `clamp(32px, 4.4vw, 52px)`       | 600    | 1.02   | `-0.05em`   |
| Body text         | `text-[16px]`                    | —      | `1.7`  | —           |
| Muted text        | `text-[13px]`                    | —      | `1.85` | —           |
| Upper-case badges | `text-[9.5px] tracking-[0.14em]` | —      | —      | `uppercase` |

## Motion System

**One motion system — used everywhere:**

- Staggered entrances are permitted on all pages, must respect `prefers-reduced-motion`, and must play once on mount without restarting on re-scroll.
- The landing page features a one-shot GSAP-staggered headline entrance on mount and proof-tab button entrance, both fully respecting `prefers-reduced-motion`.
- Reduced motion: `@media (prefers-reduced-motion: reduce)` sets all animation durations to 0.01ms and disables the signal animation and landing page staggered entrances. State changes become instant.
- The authenticated app follows the same conventions: no looping animations except progress indicators, transform and opacity only, except `height` on disclosures.
- No parallax, no scroll-jacking.
- Ticker strip (`.il-ticker`): `animation: il-ticker 42s linear infinite`. On hover, `animation-play-state: paused`. Reduced motion: `animation: none !important`.

## Components

**One component set — used everywhere:**

| Component                                         | File                              | Notes                                              |
| ------------------------------------------------- | --------------------------------- | -------------------------------------------------- |
| `HomePage`                                        | `components/HomePage.tsx`         | Landing page hero + workflow + proof tabs          |
| `ProductPage`                                     | `components/ProductPage.tsx`      | Product page with Detect/Trace/Repair              |
| `IntegrationsPage`                                | `components/IntegrationsPage.tsx` | Provider grid + comparison                         |
| `Navbar`                                          | `components/Navbar.tsx`           | Theme toggle, mobile menu, signal orange accents   |
| `Footer`                                          | `components/Footer.tsx`           | Editorial footer, outline wordmark, CTA links      |
| `LandingDemo`                                     | `components/LandingDemo.tsx`      | 4-stage artifact demo with ticker and stage labels |
| (Authenticated app components planned for future) |                                   | Will use same design tokens and motion conventions |

## Scope Boundaries

**One design system — one scope:**

- **Inifore interface (implemented):** Uses the single Proof Ledger palette (`.inifore-landing` in `fe/src/index.css`). This IS the CSS currently running in the browser, used on all pages — landing page, product pages, authenticated app when built.

- No separate "app CSS" or "landing page CSS" — one stylesheet, one palette, one design system.

- No backend contract changes. No new endpoints. The API surface is fixed.

- Existing routes, authentication, and job watching are unchanged.

- All existing data comes from the endpoints the backend already serves.

- No charts of time series. No synthetic activity. No provider logos from the network.

## Design Direction

**Single editorial broadsheet style — consistent across all pages.**

- Warm paper dark `/` warm ink dark colour scheme
- Signal orange + proof green accent system
- Newsreader serif italic + Bricolage Grotesque + IBM Plex Mono typography
- Hairline rules, square buttons, hard shadows
- Ticker strip, inverted proof band, section rhythm
- GSAP-staggered entrances on mount, respecting `prefers-reduced-motion`
- No decorative gradients, no glowing borders, no glassmorphism, no card-overload
- No pill badges, no floating blobs, no decorative animation
- Consistent vertical rhythm, consistent colour tokens on every page

**Do / don't (one system, everywhere):**

- Do: use hairline rules and section boundaries, not boxes, to separate regions.
- Do: make proof states (proven/unproven) legible from shape and color alone.
- Do: let code and identifiers be monospace and quiet so prose reads as prose.
- Do: keep the primary CTA (Schedule conversation) visually unmistakable above the fold.
- Do: use consistent typography and colour tokens on every page.
- Don't: wrap every section in a card.
- Don't: use a second accent colour for decoration.
- Don't: animate anything that is not communicating a state change or supporting the page-turner narrative.
- Don't: invent data. No charts of fabricated series, no fake provider counts, no synthetic activity.
- Don't: use different colour systems on different pages.

## Reference Lock

**Primary foundation:** The implemented "Proof Ledger" editorial broadsheet style — warm paper dark, signal orange, proof green, hairline rules, square buttons, hard shadows. Behaviour-level extraction from the running interface, no pixel copying.

**Borrowed details:** Linear's density and hierarchy discipline (one obvious primary action per screen); Stripe's technical data presentation (evidence as labelled records, provenance stated inline).

## History

This design system documents the Inifore interface as it exists and is implemented. The landing page was built first with the "Proof Ledger" editorial broadsheet style. This design system carries that visual identity forward into the authenticated application, ensuring consistency across all pages. No colour system split — one palette, one motion system, one component set, everywhere.

---

_This design system is living — it documents the implemented interface and carries the design forward as the authenticated app is built. The single colour palette ensures brand consistency from the first visitor interaction through to authenticated app usage._

