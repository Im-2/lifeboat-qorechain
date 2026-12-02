# Lifeboat design system

This file is the reference for every screen. A third-party screenshot set the typography, the header arrangement and the overall restraint. Lifeboat copies none of its logo, name, wording or imagery: everything here is original. The hero artwork is the project's own (`ui/lifeboat-herobg.png`).

## Type

| Role | Face | Notes |
|---|---|---|
| Display: page titles, hero, large numerals, wordmark | **Instrument Serif** (Google Fonts, OFL) | The italic sets one accent word per headline, e.g. "Get off the old keys before *Q-Day*" |
| Everything else: body, labels, buttons, tabs, tables | **Inter** (Google Fonts, OFL) | `font-feature-settings: "tnum"` for numbers in tables |

Both are self-hosted (SIL OFL; `@fontsource/instrument-serif` and `@fontsource-variable/inter`, Latin subset, in `app/public/fonts`), preloaded in `index.html`, and load with `font-display: swap`. There is no third-party font request, and the CSP allows fonts from the site only. Metric-matched fallback faces (`size-adjust` from measured widths) keep the swap from re-wrapping text; after those come `Georgia, serif` and `system-ui, sans-serif`.

Scale: hero 52–112 px (clamp), landing section titles 38–68 px, page titles 44–64 px, stat numerals 44–64 px, readiness score 120–200 px, body 16–18 px, labels 14 px, small print 13 px.

## Palette: pure black, no tint

There is no blue or navy anywhere. Surfaces are neutral near-black grays.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#000000` | page background, hero fade target, footer |
| `--surface` | `#0a0a0a` | inputs, code blocks, raised rows |
| `--surface-2` | `#111111` | hover |
| `--hairline` | `rgba(255,255,255,0.09)` | every divider and border |
| `--hairline-strong` | `rgba(255,255,255,0.16)` | section rules, input borders |
| `--text` | `#f5f5f5` | primary text |
| `--muted` | `#a3a3a3` | secondary text (about 8:1 on black) |
| `--faint` | `#8a8a8a` | placeholders, code comments, decorative numerals (5.7:1 on black) |
| `--ok` | `#4ade80` | verified on chain |
| `--warn` | `#fbbf24` | warning |
| `--bad` | `#f87171` | exposed |

Colour appears only on status markers. Buttons are white, or text with an underline. Code highlighting is monochrome: weight and brightness, not hue.

## Header

"Lifeboat" serif wordmark on the left. Text tabs follow: Scanner, Account, Migrate, Inspector, Recovery, Docs. The active tab is white with a 1 px underline; the others are muted. On the right sit a hairline pill reading `qorechain-diana` (with a status dot) and a white **Connect wallet** button (QoreX). The header is sticky with a translucent black background (`rgba(0,0,0,0.62)`) and a blur, so it stays readable over the hero image. Below 1020 px the tabs collapse behind a Menu button; below 560 px the wordmark, buttons and pill shrink so the header fits 375 px phones.

## Landing page (home): one long scroll

Sections, top to bottom, each with an anchor id:

| # | id | Content |
|---|---|---|
| 1 | `top` | Hero: headline, sub-line, primary button "Scan an address", links "Create an account" and "How it works", the small explanatory paragraph |
| 2 | `stats` | The four live numbers, read from the chain (a dash if unreadable) |
| 3 | `problem` | Three points on Q-Day and why assets are at risk now |
| 4 | `how` | Four numbered steps: register a key, create an account, scan and migrate, spend with PQ signatures |
| 5 | `features` | Hairline list: account, scanner, limits and allowlist, inspector, rotation/recovery/timelock, escrow and DAO modules (the last two are deployed) |
| 6 | `try` | An address field that opens the Scanner with that address |
| 7 | `verify` | The live panel that fetches runtime code and finds the `pqcVerify` address, plus the deployed contracts and key transactions linked to the explorer |
| 8 | `security` | Protected, assumed, not covered, with links to the threat model, audit status and CBOM |
| 9 | `docs-cta` | A link to `/docs` |
| 10 | `faq` | Accessible accordion built from the FAQ section of `docs/DOCUMENTATION.md` at build time |
| 11 | `start` | Final call to action |
| 12 | `footer` | Wordmark, product, learn and trust links, network info for `qorechain-diana`, the fest credit, the licence and a testnet note |

Nothing on the page is invented: no testimonials, partner logos, user counts or placeholder numbers. Every number is read live or omitted.

### Hero image

- Source: `ui/lifeboat-herobg.png` (1897 × 829, neutral grayscale). `npm run images` in `app/` writes AVIF and WebP variants to `app/public/img`: 800, 1280 and 1897 px wide for desktop, and 480 and 720 px portrait crops centred on the bright focal sphere for phones (17–56 KB each, down from 1.7 MB).
- Markup: a `<picture>` with AVIF then WebP sources and a WebP `<img>` fallback, `object-fit: cover`, `object-position: 68% 42%` on desktop (the focal sphere) and `50% 40%` on phones. Explicit `width`/`height` prevent layout shift.
- Loading: `index.html` preloads the AVIF for the matching width with `fetchpriority="high"`.
- Overlay: an absolutely positioned shade over the image: a left-to-right darkening so the headline sits on near-black, plus a vertical gradient that ends in pure `#000000` so the hero meets the next section with no seam. The header floats over the top of the hero (the hero has a negative top margin equal to the header height).
- Contrast: measured, not assumed. For each text block we computed the brightest pixel the image can put behind it (image luminance darkened by the shade) and its WCAG ratio. At 1425 px wide the worst case is 8.9:1 for the headline, 9.4:1 for the sub-line and 10.9:1 for the right-hand note, which also sits on its own `rgba(0,0,0,0.72)` blurred panel. On phones (portrait crop) the worst case is 8.0:1 for the headline and sub-line and 8.7:1 for the links and note. Lighthouse cannot measure text over an image, which is why this is checked separately.

### Motion

- Smooth scrolling to anchors, with `scroll-padding-top` for the sticky header.
- Each section fades and rises 18 px as it enters the viewport (IntersectionObserver). Both are disabled under `prefers-reduced-motion: reduce`, in which case everything is visible immediately.

## Layout elsewhere

- **Stats row.** Four columns, each with a hairline on top, a grey label, a large serif numeral and a grey sub-line.
- **Other pages.** Serif page titles, generous spacing, rows separated by hairlines rather than cards. The readiness score is a huge serif numeral out of 100, with the reasoning list beneath it.
- **Docs.** A sticky section sidebar with the active section highlighted, an "on this page" outline on wide screens, anchors on every heading, monochrome syntax highlighting with copy buttons, an SVG sequence diagram, and tables read from `deployments/diana.json`.

## Accessibility

- Every interactive element is keyboard reachable, and a skip link jumps to the main content.
- Focus shows a visible 2 px white ring (`outline: 2px solid #fff; outline-offset: 3px`).
- Muted text keeps at least 4.5:1 contrast on black.
- The FAQ uses buttons with `aria-expanded` and `aria-controls`, and regions labelled by their question.
- Status is never shown by colour alone: there is always a word ("verified", "exposed").
- Layouts are checked against the true viewport width (`clientWidth`) from 360 px up, with no horizontal overflow.
