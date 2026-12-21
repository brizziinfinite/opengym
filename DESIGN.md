# DESIGN.md — Levanta

Extracted from the live system in `frontend/src/index.css` (the header of that file explains the
four rules). This file is the summary to read before adding a screen; the CSS stays the source.

## Direction
Precision with warmth: an iOS-style dark-first app for people training at home or at the gym,
read on a phone between sets. Data is shown plainly; colour is spent on the accent and on status.

## Tokens
- Surfaces (dark default): `--bg #000`, `--bg-el #0e0e10`, `--surface #1c1c1e`, `--surface-2 #2c2c2e`, `--surface-3 #3a3a3c`. Light theme via `:root[data-theme="light"]`.
- Text: `--label`, `--label-2` (60%), `--label-3` (32%), `--label-4` (18%).
- Lines: hairlines `--hair .5px` in `--sep`; glass cards use `--glass`, `--glass-raised`, `--glass-outline`, `--glass-shadow`.
- Accent: `--acc` (per account, default green), `--acc-soft`, `--acc-line`, `--on-acc`.
- Status: `--green`, `--orange`, `--red`, `--blue`, `--teal`, `--yellow` (iOS system palette).
- Geometry: `--r-sm 8`, `--r 12`, `--r-card 14`, `--r-lg 16`, `--r-xl 22`; `--pad 16`; base spacing 8 px.
- Motion: `--ease cubic-bezier(.32,.72,0,1)`, `--fast 140ms`, `--med 220ms`. Presses scale ~2%; nothing bounces.

## Type
System sans. Weight carries meaning: 600–730 for titles, 400 for content. Numbers use
`font-variant-numeric: tabular-nums`. Minimum 13 px (`.small`); labels in caps at 10–11 px only
as eyebrows with letter-spacing.

## Components (existing classes)
`.narrow` page column · `.hdr` page header (h1 + `.sub`) · `.card` · `.row` / `.row.between` ·
`.lrow-i` icon chip · `.tag` / `.tag.acc` · `.iconbtn` · `Section`, `Row`, `Button`, `Segmented`
from `components/ui.jsx` · `Icon` from `components/Icon.jsx`.

## Rules
- Hairlines, not borders, inside lists; one outlined object per card.
- Every flex/grid child with text gets `min-width: 0`; long food names wrap, numbers never do.
- No decorative animation, scroll effects or 3D in logged-in screens.
- Feature-specific classes use a prefix (`spin-`, `home-`, `nutri-`).
