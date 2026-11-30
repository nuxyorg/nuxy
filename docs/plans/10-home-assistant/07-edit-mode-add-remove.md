# 07 — Edit mode: remove / add instead of hide

## Problem

In edit mode a hidden card is drawn dimmed with a "Hidden" badge; it is not clear it is disabled, and it
still occupies a cell.

## Behavior

- Layout stores only cards that are **on the board**. `hidden` is removed (migration: hidden items are
  dropped from the layout; they become "available" entities).
- Edit mode (`Ctrl+E`):
  - Focused card: `Delete` / `Backspace` removes it (card shrinks + fades, cell becomes empty).
    Undo: `Ctrl+Z` within edit mode restores the last removal at the same cell.
  - Empty cells are focusable in edit mode (arrows move over them like cards). A focused empty cell
    shows a `+`. Unfocused empty cells show the existing grey placeholder only.
  - `Enter` on an empty `+` cell opens an **add picker**: a list (`nuxy-list`) of entities not on the
    board, grouped by domain/area, filterable by typing. ↑/↓ + Enter adds it at that cell with its default
    size/mode (04); if the default size does not fit, try 1×1; if nothing fits, the item is disabled in the
    list with "Doesn't fit here".
  - Esc closes the picker; Esc again leaves edit mode.
- New entities that appear in HA after the layout was saved: auto-placed in the first free cell
  (today's behavior) — they do not silently go to "available".
- Status bar hints in edit mode: `⌫ Remove`, `↵ Add` (on empty cell), `S Size`, `M Mode`, `⇧+Arrows Move`.

## Tests

- `layout.test.ts`: v1 hidden → removed migration, remove frees cells, add at cell respects footprint,
  undo restores position, new entity auto-placement unchanged.
- Controller: picker lists only off-board entities; filtering; adding moves focus to the new card.
- Undo/redo stack across remove, add, move, resize, mode; commit on leaving edit mode.
- "Add all from this area" fills free cells in reading order and stops when the board is full.

## Decisions

- Removing an AC card frees its whole footprint (no reservation for removed cards).
- Undo stack covers remove, add, move, resize and mode change within one edit session (`Ctrl+Z` /
  `Ctrl+Shift+Z`); leaving edit mode commits.
- The add picker shows a live preview of the card at the selected size in the target cell before Enter.
- Add picker also offers "Add all from this area" when the user is on an area header (fills free cells in
  order).
