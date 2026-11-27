# Hexcells Mobile

A standalone, phone-optimized web version of **Hexcells Infinite** built with pure HTML, CSS, SVG, and vanilla ES Modules — zero build step, offline-capable PWA ("Add to Home Screen"), and mathematically verified zero-guessing random board generation.

## Features

- **Exact Hexcells Infinite Ruleset**
  - **Black hex adjacency clues**: plain `n`, connected `{n}`, non-connected `-n-`, and `?` mystery cells (cell clues do *not* ignore gaps in the 6-ring).
  - **Blue flower clues**: radius-2 counts (up to 18 other blue hexes, excluding center) with toggleable 30-segment flower boundary outlines.
  - **Column & diagonal line clues**: vertical `↓`, down-right `↘`, and down-left `↙` headers with plain `n`, `{n}`, and `-n-` (**ignoring gaps**, exact Hexcells Infinite rule) and toggleable guideline rays.
  - **Global Remaining counter**: active logical clue in the endgame; resolve every orange hex to complete the board.
- **100% Zero-Guess Seeded Generator (Normal & Hard Modes)**
  - **Normal Mode**: balanced classic flow with direct deductions and occasional shared-hex logic.
  - **Hard Mode**: anti-autopilot multi-clue sculptor that removes giveaway single-clue moves, increases `?` mystery hexes, and forces genuine 2–5 clue tandem deductions (combining overlapping black hexes, blue flowers, column/diagonal lines, `{n}`/`-n-` structure, remaining counter, and "what-if" logic) — still mathematically 100% zero-guessing.
  - Deterministic 8-digit seeds (`?seed=48291037&size=large&hard=1`) and **Daily Infinite** date seeds (`YYYYMMDD`, tracked separately for Normal and Hard).
  - 12 varied board topologies (grand hexagons, tall spires, broad clusters, courtyards, multi-island archipelagos, starbursts, perforated lattices, diagonal bands, and organic shapes) across **Compact** (22–36), **Classic** (40–66), **Large** (70–106), **Huge** (110–152), and **Random Mix** modes.
  - Runs off the main thread in an ES Module Web Worker for smooth 60fps mobile UX, verified end-to-end by a 3-tier pure-logic solver (single-clue exact, pairwise subset/overlap, connected-component + local hub-cluster exact search, and refutation logic).
- **Phone-First Touch Controls**
  - Large thumb-zone **Blue / Black** mode switcher.
  - **Long-press** an orange hex to perform the opposite action with a radial progress indicator.
  - **Tap** revealed black clues to dim; **tap** blue flowers or line headers for visual guides; **long-press** them to dim.
  - Smooth one-finger pan and two-finger pinch-to-zoom, plus full desktop Left/Right-click & keyboard support.
  - Auto-save progress, procedural Web Audio marimba soundscape, Light & Dark themes, and offline Service Worker caching.

## Verification

Run the Node.js ruleset, solver, and 100-board Normal + Hard Mode verification suite:

```bash
node tests/verify_engine.mjs
```
