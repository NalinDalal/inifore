# Inifore — Authenticated Application Design System

<!-- impeccable:design-schema 1 -->

## Product Surface

The authenticated application is **Operate** mode. The visitor completes a task: understand what a provider change did to their code, and get a trustworthy repair. Scanability, density, and precise technical presentation outrank expression. Brand lives in precise details.

**Status of this design system:** The colour, layout, component, and motion tokens defined in this document (Scope D) describe the **future authenticated product application**. They are locked design decisions but are **not yet implemented** in CSS. No product interface exists yet.

The public landing page (`frontend/src/pages/LandingPage.tsx`) is **Persuade** mode and owns a separate "Color Field" visual identity. It is not touched by this system. Marketing and product share the official Inifore palette but nothing else. The landing page's colours are defined in `fe/src/index.css` under `.inifore-landing` (Scope C) and remain unchanged by this document.

## Reference Lock

**Primary foundation:** Linear's density and hierarchy discipline, plus Stripe's technical data presentation. Behaviour-level extraction only, no pixel copying.

**Preserve from the product palette (brief is binding):**

- Midnight Navy `#081120` as the dark theme foundation.
- Signal Blue `#2F6BFF` for interactive elements and primary actions only.
- Drift Teal `#2ED3B7` for verified/resolved/succeeded states only.
- Alert Amber `#F5A524` for real API drift and meaningful warnings only.
- Ice Cyan `#8FD3FF` for technical data and diagram accents.
- Graphite `#111827`, Slate `#334155`, Steel `#94A3B8`, Cloud `#E2E8F0` as the neutral ramp.
- Inter as the product UI face.

**Borrowed detail 1 (Linear):** one obvious primary action per screen. Secondary actions recede to ghost buttons. The primary action on a change detail is always the next step in the pipeline, never a generic "Run".

**Borrowed detail 2 (Stripe):** evidence is presented as a labelled record. Provenance is stated inline, next to the claim it supports ("matched by code", "from the provider"). Never a generic tooltip.

**Role rules:**

- Signal Blue = interactive only. Never a background, never decorative, never a status.
- Drift Teal = success only. Never used for a link, a border, or a heading.
- Alert Amber = drift only. Never a general warning colour, never decorative.
- Ice Cyan = technical data only (file paths, field names, diagram strokes).
- Steel = metadata and secondary information only.

**Media strategy:** code-native only. No raster assets, no provider logos (the backend CSP allows only `self`, `data:`, and GitHub avatars). Provider identity uses a generated pixel mark plus the provider name.

**Reject:** purple/blue gradient overload, glowing borders, glassmorphism, every-section-is-a-card, generic dashboard templates, meaningless charts, pill-badge overuse, floating blobs, decorative animation, scattered icons, gradient buttons.

## Design Direction

**Style family:** Dark mode UI, engineered. Not cyberpunk, not neon. The feel is an instrumentation console: dark surfaces, hairline structure, one bright accent doing the work, technical type doing the labelling.

**North star thesis:** _A dark instrument panel where the only bright thing on screen is the thing that needs your attention._

**Do / don't:**

- Do: use whitespace and hairline structure, not boxes, to separate regions.
- Do: make severity and gate state legible from shape and text, not colour alone.
- Do: let code and identifiers be monospace and quiet so prose reads as prose.
- Do: keep the primary action visually unmistakable.
- Don't: wrap every region in a card.
- Don't: use a second accent colour for decoration.
- Don't: animate anything that is not communicating a state change.
- Don't: invent data. No charts of fabricated series, no fake provider counts, no synthetic activity.

## Typography

Inter Variable for all product UI text. IBM Plex Mono for code, file paths, field names, identifiers, timestamps, gate names, and provenance labels.

| Role            | Size   | Weight | Line height | Tracking          |
| --------------- | ------ | ------ | ----------- | ----------------- |
| Page title      | 22px   | 600    | 1.25        | -0.02em           |
| Section heading | 13px   | 600    | 1.4         | 0.06em, uppercase |
| Card/row title  | 14.5px | 600    | 1.4         | -0.01em           |
| Body            | 13.5px | 400    | 1.55        | 0                 |
| Secondary       | 12.5px | 400    | 1.5         | 0                 |
| Metadata        | 11.5px | 500    | 1.45        | 0                 |
| Mono label      | 11.5px | 500    | 1.45        | 0.02em            |
| Mono code       | 12.5px | 400    | 1.6         | 0                 |
| Stat figure     | 26px   | 600    | 1.1         | -0.03em, tabular  |

Type scale steps are fixed pixels, not `em`, so they do not compound. Display type is never oversized in the app: the app is an instrument, not a poster.

## Colour System

**Scope D — Authenticated product application (future).** The tokens below are the locked design system for the authenticated product application described in this document. They are not yet implemented in CSS. No product interface exists yet. Do not modify these values without re-approval through the design stage lifecycle.

The landing page uses a separate Scope C palette (`.inifore-landing` in `fe/src/index.css`) and is not affected by these tokens.

### Dark theme (primary)

| Token               | Value                    | Role                                        |
| ------------------- | ------------------------ | ------------------------------------------- |
| `--surface-canvas`  | `#081120`                | Page background                             |
| `--surface-raised`  | `#0d1729`                | Panels, cards                               |
| `--surface-overlay` | `#111f38`                | Menus, popovers, hover rows                 |
| `--surface-inset`   | `#060d1a`                | Code blocks, diff backgrounds               |
| `--surface-sunken`  | `#0a1424`                | Table header, nested wells                  |
| `--border-hairline` | `#1c2b45`                | Default dividers                            |
| `--border-strong`   | `#2a3d5c`                | Inputs, emphasised borders                  |
| `--text-primary`    | `#e8eefb`                | Headings, values                            |
| `--text-secondary`  | `#a8bad6`                | Body, descriptions                          |
| `--text-tertiary`   | `#6f829f`                | Metadata, timestamps                        |
| `--text-inverted`   | `#081120`                | Text on signal blue                         |
| `--accent`          | `#2F6BFF`                | Primary actions, active nav, focus          |
| `--accent-hover`    | `#4d80ff`                | Hover on accent surfaces                    |
| `--accent-subtle`   | `rgba(47,107,255,0.14)`  | Selected row, active nav rail               |
| `--success`         | `#2ED3B7`                | Proven, verified, passed                    |
| `--success-subtle`  | `rgba(46,211,183,0.13)`  | Success chips and banners                   |
| `--warning`         | `#F5A524`                | Real drift, degraded sync, failed gate      |
| `--warning-subtle`  | `rgba(245,165,36,0.13)`  | Warning chips and banners                   |
| `--danger`          | `#FF6B6B`                | Broken, failed, not proven                  |
| `--danger-subtle`   | `rgba(255,107,107,0.13)` | Danger chips and banners                    |
| `--data`            | `#8FD3FF`                | Technical data, file paths, diagram strokes |
| `--info-subtle`     | `rgba(143,211,255,0.12)` | Neutral info chips                          |

### Light theme

| Token               | Value                   |
| ------------------- | ----------------------- |
| `--surface-canvas`  | `#F4F6FA`               |
| `--surface-raised`  | `#FFFFFF`               |
| `--surface-overlay` | `#FFFFFF`               |
| `--surface-inset`   | `#F1F4F9`               |
| `--surface-sunken`  | `#EDF1F7`               |
| `--border-hairline` | `#E1E7F0`               |
| `--border-strong`   | `#C8D2E0`               |
| `--text-primary`    | `#0C1526`               |
| `--text-secondary`  | `#44536B`               |
| `--text-tertiary`   | `#6B7A91`               |
| `--text-inverted`   | `#FFFFFF`               |
| `--accent`          | `#1E5AE8`               |
| `--accent-hover`    | `#1749C7`               |
| `--accent-subtle`   | `rgba(30,90,232,0.10)`  |
| `--success`         | `#0E9E84`               |
| `--success-subtle`  | `rgba(14,158,132,0.12)` |
| `--warning`         | `#B26A00`               |
| `--warning-subtle`  | `rgba(178,106,0,0.12)`  |
| `--danger`          | `#C4362F`               |
| `--danger-subtle`   | `rgba(196,54,47,0.10)`  |
| `--data`            | `#0B6E8C`               |
| `--info-subtle`     | `rgba(11,110,140,0.10)` |

Light-theme status colours are darkened so they clear WCAG AA on white. The hue is preserved; only lightness moves.

### Semantic status mapping

| State                | Token         | Shape/label so colour is never alone |
| -------------------- | ------------- | ------------------------------------ |
| Breaking change      | danger        | Filled square, "breaking"            |
| Warning / degraded   | warning       | Hollow square, "warning"             |
| Info / neutral       | text-tertiary | Hollow circle, "info"                |
| Affected             | danger        | "affects your code"                  |
| Potentially affected | warning       | "needs review"                       |
| Not affected         | success       | "no impact"                          |
| Not investigated     | text-tertiary | "not investigated"                   |
| Gate passed          | success       | "PASS", check glyph                  |
| Gate failed          | danger        | "FAIL", cross glyph                  |
| Proven remediation   | success       | "proven"                             |
| Not proven           | warning       | "not proven"                         |
| Sync ok              | success       | dot                                  |
| Sync degraded        | warning       | hollow dot                           |
| Sync error           | danger        | filled dot                           |
| Job running          | accent        | animated progress bar                |

## Layout

| Token                 | Value                              |
| --------------------- | ---------------------------------- |
| `--rail-width`        | 236px                              |
| `--content-max`       | 1400px                             |
| `--content-gutter`    | 32px (24px at ≤1280, 16px at ≤768) |
| `--radius-sm`         | 4px                                |
| `--radius-md`         | 6px                                |
| `--radius-lg`         | 10px                               |
| `--radius-pill`       | 999px                              |
| `--row-height`        | 36px                               |
| `--control-height`    | 32px                               |
| `--control-height-lg` | 38px                               |

The shell is a two-column grid: fixed rail, then a scrolling content column. On ≤980px the rail becomes a horizontal top bar.

Spacing follows a 4px base: 4, 8, 12, 16, 20, 24, 32, 40, 56, 72.

### Breakpoints

| Name | Width | Behaviour                                                           |
| ---- | ----- | ------------------------------------------------------------------- |
| `xs` | <480  | Single column. Stat grid 1-col. Rail collapses to icons + brand.    |
| `sm` | <768  | Single column. Detail grid stacks. Code blocks scroll horizontally. |
| `md` | <1024 | Rail becomes a horizontal top bar. Stats 2-col.                     |
| `lg` | <1280 | Content gutter tightens. Stats stay 4-col.                          |
| `xl` | ≥1280 | Full layout.                                                        |

Hierarchy restructures, it does not merely shrink: the rail changes orientation, stat grids change column count, the detail grid splits to one column, tables become stacked rows below 640px.

## Elevation

Flat by default. Three levels only:

- Level 0: hairline border, no shadow (panels, rows).
- Level 1: hairline border plus `0 1px 2px rgba(0,0,0,0.24)` (popovers, dropdowns).
- Level 2: hairline border plus `0 16px 40px -12px rgba(0,0,0,0.55)` (modals, toasts).

No glow. No coloured shadow. No shadow on the page canvas.

## Icon System

Custom code-native SVG only, 16px default, 1.5px stroke, round caps, currentColor. No icon library dependency. Icons appear only where they carry meaning: provider marks, severity glyphs, gate results, section headers. Never decorative, never scattered.

### Pixel mark system

Provider identity uses a deterministic 8×8 pixel mark derived from a hash of the provider name. It reads as a small structured glyph, not a retro sprite. Rules:

- Grid 8×8, cell 2px, total 16px.
- Symmetric horizontally so it reads as a designed mark, not noise.
- Pattern derived from a stable hash so the same provider always gets the same mark.
- Colour from the data palette, never from status colours.
- Renders as inline SVG, no network request.

Used for: provider identity in lists and detail headers, the source-kind glyph, and the empty-state illustrations.

## Motion System

Every animation is one-shot unless it is a progress indicator. Transform and opacity only, except `height` on disclosures.

| Token              | Duration | Curve                           | Use                             |
| ------------------ | -------- | ------------------------------- | ------------------------------- |
| `--motion-in`      | 140ms    | `cubic-bezier(0.16, 1, 0.3, 1)` | Element entering                |
| `--motion-out`     | 110ms    | `cubic-bezier(0.4, 0, 1, 1)`    | Element leaving                 |
| `--motion-press`   | 90ms     | `cubic-bezier(0.16, 1, 0.3, 1)` | Button press, scale to 0.97     |
| `--motion-panel`   | 200ms    | `cubic-bezier(0.16, 1, 0.3, 1)` | Panel expand, height            |
| `--motion-route`   | 180ms    | `cubic-bezier(0.16, 1, 0.3, 1)` | Route content fade and 8px rise |
| `--motion-signal`  | 900ms    | `cubic-bezier(0.16, 1, 0.3, 1)` | Drift signal travel             |
| `--motion-stagger` | 40ms     | linear                          | List rows, max 6 items          |

**The signature motion: the drift signal.** A pixel pulse travels from the provider mark across the change record to the affected code location, then to the gate results. It appears once when a change detail loads, or on demand via a replay control. It is a visual explanation of a recorded pipeline, never a live status animation.

**Rules:**

- One motion per event. The element carrying the change animates; the rest update instantly.
- Nothing loops except job progress bars, which are functional.
- No parallax, no scroll-jacking, no staggered entrances on every page load.
- Reduced motion: `@media (prefers-reduced-motion: reduce)` sets all durations to 0.01ms and disables the signal animation entirely. State changes become instant.

## Components

| Component       | File                          | Notes                                                        |
| --------------- | ----------------------------- | ------------------------------------------------------------ |
| `AppShell`      | `components/AppShell.tsx`     | Rail, header, content slot, toast host, command palette host |
| `NavRail`       | `components/NavRail.tsx`      | Sections, active state, status footer                        |
| `PixelMark`     | `components/PixelMark.tsx`    | Deterministic 8×8 provider mark                              |
| `StatusChip`    | `components/StatusChip.tsx`   | Tone + glyph + label, never colour alone                     |
| `SeverityGlyph` | `components/StatusChip.tsx`   | Square/hollow-square/hollow-circle                           |
| `GateRow`       | `components/GateRow.tsx`      | Gate name, pass/fail, detail                                 |
| `DiffViewer`    | `components/DiffViewer.tsx`   | Side-by-side or unified diff with line numbers               |
| `ImpactList`    | `components/ImpactList.tsx`   | `file:line`, field, confidence, snippet                      |
| `ProviderMark`  | `components/PixelMark.tsx`    | Pixel mark + provider name + source kind                     |
| `StatFigure`    | `components/StatFigure.tsx`   | Tabular figure + label + optional delta hint                 |
| `DataTable`     | `components/DataTable.tsx`    | Dense table, stacked rows on mobile                          |
| `EmptyState`    | `components/EmptyState.tsx`   | Pixel illustration, explanation, one action                  |
| `LoadingBlock`  | `components/LoadingBlock.tsx` | Skeleton, no spinner                                         |
| `ToastHost`     | `components/ToastHost.tsx`    | Queued toasts, tone, auto-dismiss                            |
| `DriftSignal`   | `components/DriftSignal.tsx`  | The signature pipeline animation                             |
| `Field`         | `components/ui.tsx`           | Label, control, hint, error                                  |
| `Button`        | `components/ui.tsx`           | Primary, ghost, danger, sizes                                |

## CSS Architecture

The existing `styles.css` mixes three things in one file: Tailwind theme tokens, the legacy authenticated-app stylesheet, and the landing page's scoped rules. That layering caused the `.hidden { display:none !important }` conflict where the legacy layer's `!important` beat Tailwind's responsive `hidden`/`sm:block` utilities.

### New structure

```
frontend/src/styles.css
  @layer theme        → Tailwind theme tokens (@theme block) + design tokens
  @layer base         → element resets, focus rings, scrollbars, reduced motion
  @layer components   → new authenticated-app component classes
  @layer legacy       → old authenticated-app rules, scoped under .app-legacy
  @layer marketing    → landing-page-only rules, scoped under .color-field
```

**Implementation status:** The `@layer components`, `@layer legacy`, and `.app-shell` scope class are **planned but not yet implemented**. No authenticated product interface exists in the repository. The only rendered interface is the landing page, which uses `.inifore-landing` scope class under `@layer marketing` conventions.

Rules:

1. The legacy layer's `.hidden` `!important` is removed and replaced with a scoped rule that cannot reach Tailwind utilities. Verified against the landing page test.
2. No new global element selectors outside the `base` layer.
3. The landing page's scope class `.color-field` and the app's scope class `.app-shell` never overlap, so a landing rule can never affect the app and vice versa.
4. Both themes are driven by CSS custom properties on a scope class, so a theme switch is a variable swap, not a re-render.
5. Tailwind utilities are the default. New component classes are added only where a utility cannot express the pattern (the pixel mark grid, the diff gutter alignment, the signal animation).

## Scope Boundaries

- **Landing page (implemented):** Uses Scope C palette (`.inifore-landing` in `fe/src/index.css`). Not modified by this work except to remove the `.hidden` conflict and to share the base layer rules.
- **Authenticated product application (future, planned):** Uses Scope D tokens defined in this document (Colour System, Layout, Components, Motion sections). Not yet implemented. No `.app-shell` scope class or product theme CSS exists yet.

- No backend contract changes. No new endpoints. The API surface is fixed.
- Existing routes, authentication, and job watching are unchanged.
- All existing data comes from the endpoints the backend already serves. Where a distribution is needed (severity, classification, provider counts), it is computed client-side from `/api/v1/changes`.
- No charts of time series. No synthetic activity. No provider logos from the network.
