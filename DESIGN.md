# Design

<!-- impeccable:design-schema 1 -->

Recorded from the built surfaces, not from intention. Ground truth is
`polished-app/landing-page/index.html` (Persuade) and
`polished-app/dashboard-page/index.html` (Operate). Seed key `dde0ebd7`.

## The world

**Matisse cut-outs — *gouaches découpées*.** Flat, saturated colour shapes with
clean scissor edges pasted on a paper ground, at deliberately mismatched scale.

The world was chosen because it collapses into the product's mechanism: a
mandate *is* a cut-out — a hard-edged piece of fixed size, lifted out of the
whole. Bounded authority and cut paper are the same idea, so the aesthetic
argues the thesis instead of decorating it.

Hard constraint from the brief: **no wrinkles, creases, folds, tears, distress,
grain, or aged-paper texture.** Every edge is clean and flat. The register is
minimal, clean, coloured, professional — not scrapbook, not maximalist.

The prior dark-navy interface is anti-reference, not heritage. Do not
reintroduce it.

## Use scene and colour strategy

Someone at a desk or on a phone in daylight, deciding how much money to hand to
a piece of software. That scene forces a **light ground** — this is a
money-control surface read in bright ambient light, not a mood surface.

Colour strategy: **Committed.** Ultramarine owns whole regions (the landing
hero, the dashboard authority band) rather than appearing as an accent on
neutral.

## Tokens

Both surfaces declare an identical `:root`. No hex values appear outside it.

| Token | Value | Role |
|---|---|---|
| `--ground` | `#F2F1EC` | Paper ground |
| `--ground-2` | `#FFFFFF` | Face of a cut piece |
| `--ink` | `#141518` | Primary text, ink fields |
| `--ink-2` | `#50555E` | Secondary text (6.6:1 on ground) |
| `--ink-3` | `#666B73` | Tertiary text (4.7:1 on ground) |
| `--accent` | `#2036CE` | Ultramarine; committed field colour (8.4:1 with white) |
| `--accent-ink` | `#FFFFFF` | Text on ultramarine |
| `--accent-2` | `#E4D64B` | Citron; emphasis, meter fill |
| `--positive` | `#0B7A57` | Jade; approved (4.7:1) |
| `--warning` | `#96540F` | Paused (5.2:1) |
| `--danger` | `#B8321F` | Vermilion; declined, destructive (5.3:1) |
| `--lift` | `0 14px 30px -12px rgba(20,21,24,.34)` | Lifted piece |
| `--rest` | `1px solid rgba(20,21,24,.16)` | Pasted-flat piece |
| `--r-sm/md/lg` | `8 / 14 / 16px` | Radii |
| `--s-1…--s-8` | `4 8 12 20 32 52 84 132px` | Spacing scale |
| `--ease` | `cubic-bezier(.16,1,.3,1)` | Exponential ease-out |
| `--dur` | `620ms` | Base duration |
| `--snip` | `polygon(...)` | The cut-edge silhouette |

## The cut piece

One component carries the whole system.

```css
.piece      { background: var(--ground-2); clip-path: var(--snip);
              box-shadow: var(--lift); border: none }
.piece--flat{ box-shadow: none; outline: var(--rest); outline-offset: -1px }
```

- **The cut edge** is `clip-path` with two opposite corners snipped (16px
  desktop, 10–12px on small viewports). It is geometry, never a texture or an
  image.
- **Elevation is declared exactly once.** A lifted piece has a shadow and no
  border. A pasted-flat piece has a hairline outline and no shadow. Never both
  — that combination is the ghost card.
- **Scale is hierarchy.** Pieces are sized by importance, not by grid fairness.
- **Pieces repack** at narrow widths; they do not reflow a generic card grid.

Decorative Matisse shapes (`.shape`) are flat colour fields via `border-radius`
or `clip-path`, positioned to bleed off the hero and clipped by its
`overflow:hidden`. They are geometry only — no shaded, perspectived, or
figurative illustration anywhere.

## Type

Self-hosted, served from `/assets/fonts/` by `polished-app/server.mjs`. No
runtime request ever leaves the origin.

- **Display — Bricolage Grotesque** 600/800. `--f-display`. Headings, amounts,
  wordmark. Tracking `-.03em`, floor `-.04em`. Display caps at 6rem.
- **Text — Archivo** 400/500/600/700. `--f-text`. Body, labels, controls.
  Body measure held to 46–75ch.
- All monetary and counted values carry `font-variant-numeric: tabular-nums`
  via `.tnum`.

Both stacks end in a real system fallback, so a page is legible before the
woff2 lands. Adding a weight means running the font fetcher and adding a
`@font-face` with its `unicode-range`.

## Icons

Authored inline SVG on a 24px box, `stroke-width` 2–2.4 for UI and 1.6 for
empty-state illustrations, `currentColor` throughout. The dashboard keeps them
in a single `I` map.

**No emoji and no Unicode glyphs as icons.** The previous build used
💳 ↻ ✕ 📈 🛒 ⚡ ⚠️ ✅ ⏳; all are gone and must not return.

## State and status

Status is **never colour alone**. Every `.chip` pairs a tone with a drawn mark
and a word: Active, Paused, Cancelled, Approved, Declined, Failed, Expired,
Pending.

Feedback names the problem *and* the recovery. The `say()` helper renders a
headline plus a recovery sentence; a bare error string is not acceptable copy.

Required states for any new surface: hover, disabled, loading (skeleton, not
the word "Loading"), error, and a real empty state that explains what would
fill it.

## Motion

**One authored moment per surface**, orchestrated, never scattered hovers.

- Landing: cut pieces settle onto the page once, staggered ~70ms by reading
  order, via `IntersectionObserver`. Content is visible by default; motion only
  moves it.
- Dashboard: the authority meter fills with `transform: scaleX()`. Never
  animate `width`, `height`, `padding`, or `margin`.
- Every surface honours `prefers-reduced-motion: reduce`, which collapses all
  durations to 1ms and drops transforms.

## Layout

- Shell max-width 1180px (landing) / 1120px (dashboard), `--s-4` gutters.
- More space above a heading than below it.
- Breakpoints: 1000px (landing composition), 820px (dashboard rows and the
  desktop/thumb nav switch), 640px (single column, reduced snip and spacing).
- Verified at 390px and 1440px with `document.scrollWidth == clientWidth`;
  horizontal page scroll is a defect.

## Information architecture — dashboard

Six equal stacked panels were replaced by:

1. A committed **authority band**: one number, the remaining spendable total,
   over a citron meter, with cards / standing / settled as secondary facts.
   The meter hides entirely when there is no authority to draw against.
2. Five **tabs** (`role="tablist"`, arrow/Home/End keys): Standing authority,
   Payment methods, Watchlist, Cart, Ledger.

One-time mandates and subscriptions are the same primitive and share the
Standing authority tab behind a frequency filter, fed by both `/api/mandates`
and `/api/subscriptions`.

## Accessibility floor

Keyboard operable throughout; real `<button>`, `<label>`, `<form>` semantics.
A 3px `--accent` focus ring at 2–3px offset. Skip link on both pages. WCAG AA
text contrast (values above). Status carries a non-colour signal. Meters expose
`role="img"` with a spoken label.

`window.confirm` and `window.prompt` are banned: destructive actions use an
inline confirm that names what is being destroyed, and data entry uses real
forms.

## Copy

Product's own language, plainly. Controls name their action ("Grant authority",
"Quote & approve"), not their widget.

Two standing rules:

- **No invented proof.** No customers, testimonials, logos, counts, GMV,
  latency, pricing, funding, or compliance claims. See PRODUCT.md → Evidence on
  Hand. Demonstration data is design material and is labelled as such; claims
  are not inventable.
- **Prava is a vendor, never the brand.** It may be named factually as the
  payment rail alongside Shopify UCP.

Em-dashes are kept out of body copy; the mechanical detector flags saturation
as an AI cadence tell.

## Naming

The product name is undecided and will change. Each page carries the wordmark
in exactly one place, marked
`<!-- PRODUCT NAME: single source of truth. Rename here only. -->`. Keep it
that way so the rename stays a one-line edit.

## Verification

`node <impeccable>/scripts/detect.mjs polished-app/landing-page/index.html polished-app/dashboard-page/index.html`
must exit 0 with no advisories before any UI change ships.
