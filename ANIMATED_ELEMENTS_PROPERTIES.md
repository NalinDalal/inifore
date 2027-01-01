## Landing Page Animated Elements — Design Properties

### 1. Hero Headline (`#top h1`)

**HTML structure:**
```html
<h1 className="mt-9 mb-0 text-[clamp(44px,8vw,114px)] leading-[0.93] font-semibold tracking-[-0.055em] text-(--text) sm:mt-11">
    <span className="block">API changes land.</span>
    <span className="il-serif block text-(--accent-text)">
        Your code adapts.
    </span>
    <span className="il-outline block">
        Automatically.
    </span>
</h1>
```

**Color tokens (from `.inifore-landing` in `index.css`):**
- `--text: #f4eee3` — default text color (light mode dark bg)
- `--accent: #ff5a1f` — signal orange (used for accent UI elements)
- `--accent-ink: #17120e` — orange ink (text on orange backgrounds)
- `--accent-text: #ff7c4d` — lighter orange accent for text

**Typography:**
- **`API changes land.`** (`span.block`): 
  - Font: `var(--font-sans)` = **Inter Variable**
  - Size: `clamp(44px, 8vw, 114px)` — responsive, scales with viewport
  - Weight: `font-semibold`
  - Tracking: `[-0.055em]`
  - Line height: `0.93`
  - Color: `var(--text)` = `#f4eee3`
  
- **`Your code adapts.`** (`span.il-serif`):
  - Font: **Newsreader Variable**, italic, weight 430
  - Letter-spacing: `-0.018em`
  - Color: `var(--accent-text)` = `#ff7c4d` (lighter orange)
  - Effect: italic serif provides contrast against the sans-serif headline

- **`Automatically.`** (`span.il-outline`):
  - Font: **Newsreader Variable**, italic, weight 430
  - `color: transparent; -webkit-text-stroke: 1.5px var(--text)` — outlined text
  - Effect: creates a "stroke-only" appearance where only the text color (#f4eee3) shows through the stroke
  - Adds visual depth: the headline appears to have a double-layer effect

**GSAP animation properties (added):**
- Each span animates from `{opacity: 0, y: 20}` → `{opacity: 1, y: 0}` over 0.5s
- Easing: `power2.out`
- Stagger: 150ms between first and second, 150ms between second and third
- **Reduced-motion guard**: when `prefers-reduced-motion: reduce`, all spans instantly set `opacity: 1`, `transform: none` — no animation

**Proof tablist buttons** (`#proof-tab-change`, `#proof-tab-impact`, `#proof-tab-repair`, `#proof-tab-proof`):

**Color tokens:**
- Default state: `text-(--muted)` = `#857968` (quiet gray)
- Hover: `hover:bg-(--surface2) hover:text-(--text)` — surface `#221d18` + text `#f4eee3`
- Selected/active: `bg-(--text) text-(--bg)` — inverted colors for the active tab
- Active accent: `text-(--accent-text)` = `#ff7c4d` + `bg-(--text)` = `#f4eee3`

**Typography for buttons:**
- Font: `font-mono text-[9.5px] tracking-[0.08em] text-(--muted) uppercase`
- Size: `9.5px`
- Weight: implicit from `font-mono`
- Tracking: `0.08em`
- Text transform: `uppercase`
- Style: `relative flex flex-col items-start gap-1 border-r border-(--line) px-3 py-4`

**GSAP animation properties:**
- Each button animates from `{opacity: 0, y: 20, scale: 0.95}` → `{opacity: 1, y: 0, scale: 1}` over 0.5s
- Easing: `power2.out`
- Stagger: 120ms between each button (CHANGE → IMPACT → REPAIR → PROOF)
- **Reduced-motion guard**: same pattern — instant appearance when `prefers-reduced-motion` is set

### Color Palette Summary (`.inifore-landing` dark mode)

| Token | Value | Used By |
|---|---|---|
| `--bg` | `#13100d` | Page background |
| `--text` | `#f4eee3` | Headline body color |
| `--muted` | `#b9ae9c` | Subsidiary text (pagination, meta) |
| `--quiet` | `#857968` | Uppercase labels, minor text |
| `--accent` | `#ff5a1f` | Accent color — hero dot, links, states |
| `--accent-ink` | `#17120e` | Text on accent backgrounds |
| `--accent-text` | `#ff7c4d` | Lighter accent — on `Your code adapts.` span |
| `--line` | `#2f2821` | Hairline rules, dividers |
| `--line-strong` | `#4a3f33` | Stronger dividers, border states |

### Typography Scale (Hero Headline)

| Element | Font Family | Size | Weight | Line H | Tracking | Color |
|---|---|---|---|---|---|---|
| `API changes land.` | Inter Variable | `clamp(44px, 8vw, 114px)` | 600 (sem-semibold) | 0.93 | `-0.055em` | `#f4eee3` |
| `Your code adapts.` | Newsreader Variable (italic) | inherited | 430 | inherited | `-0.018em` | `#ff7c4d` |
| `Automatically.` | Newsreader Variable (italic, outlined) | inherited | 430 | inherited | `-0.018em` | `var(--text)` via stroke |

### How the Animation Respects the Design

| Aspect | Implementation |
|---|---|
| **Color preservation** | GSAP `fromTo` only animates `opacity` and `transform` (`y`, `scale`) — never changes `color` or `backgroundColor`. The design tokens remain intact. |
| **Font integrity** | Animation targets the computed style values only — `font-family`, `font-weight`, `letter-spacing` are untouched. The Newsreader italic and Inter sans remain as designed. |
| **Outlined text** | `span.il-outline` uses `color: transparent; -webkit-text-stroke: 1.5px var(--text)`. GSAP animates `opacity` and `transform` only — the stroke remains visible at all times. |
| **Responsive scaling** | The `clamp(44px, 8vw, 114px)` size is a CSS property — GSAP does not interfere with the clamp function. The animation plays at whatever size the viewport dictates. |
| **Reduced-motion** | The `useEffect` guard checks `matchMedia('(prefers-reduced-motion: reduce)')` before any GSAP calls. If true, all elements set `style.transition = 'none'` + `opacity: 1` + `transform: none` — design is preserved, animation is simply disabled. |

### Before vs After — Visual Properties

| Property | Before (static) | After (animated) |
|---|---|---|
| `API changes land.` | Instant appearance, static | Fades/slides up from `y:20` over 0.5s, staggered 150ms |
| `Your code adapts.` | Instant appearance, static | Fades/slides up 150ms after first, same easing |
| `Automatically.` | Instant appearance, static | Fades/slides up 150ms after second, same easing |
| `CHANGE` button | Instant appearance, static | Fades/scale up 120ms after CHANGE |
| `IMPACT` button | Instant appearance, static | Fades/scale up 120ms after CHANGE |
| `REPAIR` button | Instant appearance, static | Fades/scale up 120ms after IMPACT |
| `PROOF` button | Instant appearance, static | Fades/scale up 120ms after REPAIR |

All color values, fonts, spacing, and hierarchy remain exactly as designed in `index.css` — the animation only adds motion *on top of* the existing visual design.