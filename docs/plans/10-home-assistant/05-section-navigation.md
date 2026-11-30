# 05 — Section navigation (drill-in panels)

## Goal

Details below a card (AC "More settings", sensor readings `M`, future history) currently expand inline
and push the layout around. Replace that with a drill-in: the panel takes the whole tool area, is its
own scrollable view, and Back returns to exactly where the user was.

## Behavior

- Navigation is a stack in the controller: `views: View[]`, `View = { kind: 'grid' } |
{ kind: 'section', entityId, section: 'more' | 'readings' | 'history' | ..., title }`.
- Opening a section (Enter on "More settings", `M`, Enter on a detail card) pushes a view.
  - Transition: grid slides out to the left a little + fades, panel slides in from the right
    (`--motion-duration-moderate`, `--motion-ease-emphasized`); reduced motion → crossfade.
  - Header: back chevron + card name + section title (breadcrumb `Salon AC › More settings`).
- Inside the panel: a `nuxy-scroll-area` with grouped rows (same groups as today: Cleaning, Sensing,
  Saving, Sleep, Air, Room). ↑/↓ move between rows and scroll the focused row into view;
  `PageUp`/`PageDown` jump by a group. Row actions keep their current keys.
- **Back**: `Esc` or `Backspace` (when not editing a value) or `Alt+←` pops the view. Reverse
  transition. Grid restores scroll position and focus to the exact nav target that opened the panel
  (`data-nav-id`), including inside the AC card.
- `Esc` at the grid root keeps today's behavior (closes/hides per shell rules).
- Panels are lazily rendered; the grid stays mounted (hidden) so returning is instant and keeps state.
- Live updates (01) keep flowing into an open panel.
- Omnibar typing while a panel is open: pops to the grid and filters (search always wins).

## Applies to

- AC: "More settings" (replaces inline `showMore` expand), `M` sensor readings, filter popover stays a
  popover (it is one action, not a section).
- Plugs / sensors in `detail` mode (04): Enter opens a panel with all readings + 24 h charts (06).

## Tests

- Controller: push/pop stack, focus target restored, omnibar input pops to grid, live update reaches
  open panel.
- Nested views: breadcrumb path, one level per Esc, per-section scroll memory.
- e2e (if feasible): open More settings → Esc → focus is back on the More button.

## Decisions

- Inline expand (`showMore`) is removed entirely; More settings is only a section view.
- Nesting is allowed (e.g. small AC card → full card view → More settings); the breadcrumb shows the
  whole path and each Esc pops one level. Max depth is not limited, but every view has a working Back.
- Section views get a status-bar hint `Esc Back`.
- Sections remember their own scroll position for the tool session (reopening More settings returns to
  the same row).
