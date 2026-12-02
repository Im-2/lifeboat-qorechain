# Lifeboat design system

This file is the reference for every screen from Phase 3 on. A third-party screenshot set the
typography, the header arrangement and the overall restraint. Lifeboat copies none of its
logo, name, wording or imagery: everything here is original.

## Type

| Role | Face | Notes |
|---|---|---|
| Display: page titles, hero, large numerals, wordmark | **Instrument Serif** (Google Fonts, OFL) | The italic sets one accent word per headline, e.g. "Get off the old keys before *Q-Day*" |
| Everything else: body, labels, buttons, tabs, tables | **Inter** (Google Fonts, OFL) | `font-feature-settings: "tnum"` for numbers in tables |

Both load with `font-display: swap`. Fallbacks: `Georgia, serif` and `system-ui, sans-serif`.

Scale: hero 64–88 px (clamp), page title 48–56 px, stat numerals 48–56 px, readiness score
120–160 px, body 16–18 px, labels 14 px, small print 13 px.

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg` | `#07080d` | page background |
| `--surface` | `#0d0f16` | inputs, code blocks, raised rows |
| `--surface-2` | `#141722` | hover |
| `--hairline` | `rgba(255,255,255,0.09)` | every divider and border |
| `--text` | `#f4f5f7` | primary text |
| `--muted` | `#9aa0ad` | secondary text, inactive tabs (AA contrast on `--bg`) |
| `--ok` | `#4ade80` | verified on chain |
| `--warn` | `#fbbf24` | warning |
| `--bad` | `#f87171` | exposed |

Colour appears only on status markers. Buttons are white, or text with an underline.

## Layout

- **Header.** "Lifeboat" serif wordmark on the left. Text tabs follow: Scanner, Account, Migrate, Inspector, Recovery, Docs. The active tab is white with a 1 px underline; the others are muted. On the right sit a hairline pill reading `qorechain-diana` (with a status dot) and a white **Connect wallet** button (QoreX). Below 820 px the tabs collapse behind a Menu button.
- **Hero (home).** The headline, one muted sentence, a white **Scan an address** button, and two underlined links, *Create an account* and *How it works*. A small right-aligned paragraph says every action needs a post-quantum signature checked on chain. The background is a faint lattice drawn in CSS and SVG (an original nod to lattice cryptography), with no stock imagery.
- **Stats row.** Four columns, each with a hairline on top, a grey label, a large serif numeral and a grey sub-line:
  - accounts created
  - PQ-signed actions executed
  - keys registered
  - value held in Lifeboat accounts

  Every number is read live from the chain (factory `AccountCreated`, account `ActionExecuted` and balances). A number that cannot be read shows "—". There are never placeholder numbers.
- **Other pages.** Serif page titles, generous spacing, rows separated by hairlines rather than cards. The readiness score is a huge serif numeral out of 100, with the reasoning list beneath it.

## Accessibility

- Every interactive element is keyboard reachable.
- Focus shows a visible 2 px ring (`outline: 2px solid #fff; outline-offset: 3px`).
- Muted text keeps at least 4.5:1 contrast on the background.
- Status is never shown by colour alone: there is always a word ("verified", "exposed").
- `prefers-reduced-motion` turns off transitions.
