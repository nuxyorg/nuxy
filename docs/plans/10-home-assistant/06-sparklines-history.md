# 06 — 24 h sparklines & history

## Goal

Show the last 24 hours for numeric readings — temperature, plug power, and any other numeric sensor
(humidity, energy, air quality, battery, signal) — small on the card, large on demand.

## Data

- Source: WebSocket `history/history_during_period` (`minimal_response`, `no_attributes`,
  `significant_changes_only: false`) for the visible numeric entities, start = now − 24 h.
  REST fallback: `/api/history/period/<start>?filter_entity_id=...&minimal_response`.
- One batched request per open (all visible ids), cached in the backend for 5 min; live state events (01)
  append points so the line keeps moving without refetching.
- Downsample to ≤ 96 points (15 min buckets: min/max/mean kept per bucket) before sending to the
  frontend. Non-numeric states (`unavailable`, `unknown`) become gaps, not zeros.
- Only `sensor` entities with `state_class` measurement/total(\_increasing) or a numeric unit qualify.

## On the card

- Sparkline under the primary reading when the card size allows it (1×2, 2×1, AC readings line).
  1×1 cards: no sparkline.
- Drawn with a small inline SVG (`<nuxy-sparkline>` in ui-default if one does not exist — check the
  UI Gallery first). No axes, no labels; the current point as a dot; min/max shown only on focus.
- Color: neutral line; abnormal section (03) tinted warning color.

## Detail view

- Enter on a reading (or the card in `detail` mode) opens a section panel (05) with one chart per reading:
  24 h line with axes, min / max / average, and ←/→ to move a cursor that reads out time + value.
  Range keys: `1` = 24 h, `7` = 7 days (re-fetch with hourly statistics: `recorder/statistics_during_period`).
- Energy totals (`total_increasing`) show per-hour bars instead of a line.

## Abnormal temperature

Feeds spec 03: rule runs over the 24 h series, marks the offending range; the card gets the `!` badge and
the detail chart highlights the range.

## Tests

- `history.test.ts`: response parsing, gap handling, downsampling (bucket min/max preserved),
  live append + window trimming, cache expiry.
- `problems.test.ts`: abnormal temperature cases (spike, drift, absolute band, gaps not counted).

## Decisions

- Entities excluded from the recorder show "No history recorded" in the panel and no sparkline on the
  card (the card layout does not leave an empty gap).
- `<nuxy-sparkline>` and `<nuxy-line-chart>` go into ui-default (with UI Gallery entries) if they do not
  exist, so other extensions can use them; Home Assistant does not ship private chart code.
- Chart cursor: ←/→ move one bucket, `Shift+←/→` an hour, `Home`/`End` start/end. The readout is
  announced via `aria-live` for screen readers.
- Range keys `1` (24 h) and `7` (7 days) plus `3` (30 days, statistics) in the detail view.
- Comparison: in the detail view, `C` overlays the previous period (yesterday / last week) as a faint
  line.
