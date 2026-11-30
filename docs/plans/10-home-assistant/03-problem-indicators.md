# 03 — Problem indicators (`!`)

## Goal

Make "something is wrong here" one consistent visual across the Home Assistant tool: a round
orange (warning) or red (critical) `!` badge. The AC filter alert is the first instance; generalise it.

## Behavior

- One component/helper `renderProblem(problems)` used by every card size. Placement:
  - 1×1 / 1×2 / 2×1 tiles: top-right corner of the tile.
  - AC card: where the filter alert sits today (gauge gap; header when off / small).
- A card can have several problems; the badge shows the highest severity, with a count if > 1.
- The badge is focusable (part of the card's nav targets). `Enter` opens a popover listing each problem:
  title, one-line explanation, and an action if one exists (filter → Reset). Esc closes.
- Problems come from pure rule functions `(entity, related, history?) → Problem[]` in
  `utils/problems.ts`, so each rule is unit-testable:

| Rule                     | Source                                             | Severity           |
| ------------------------ | -------------------------------------------------- | ------------------ |
| Filter needs cleaning    | existing filter logic (moved here)                 | warning            |
| Entity `unavailable`     | `state === 'unavailable'` for > 60 s               | warning            |
| Battery low              | related `sensor.*_battery` < 15 % (critical < 5 %) | warning / critical |
| Abnormal temperature     | 24 h history (spec 06)                             | warning            |
| Door open too long       | `binary_sensor` door open > 15 min (configurable?) | warning            |
| Plug drawing while "off" | switch off but power > 5 W (broken relay / stale)  | warning            |

- Abnormal temperature (needs 06): value outside the 24 h mean ± 3σ, or a change > 4 °C within 30 min,
  or outside an absolute band (< 10 °C / > 35 °C indoors). Rule is pure over the history series.
- Disconnected is **not** a problem badge (see 02).
- Severity colors use theme tokens (`--color-warning`, `--color-danger`), not hard-coded orange.

## Tests

- `problems.test.ts`: one table-driven test per rule, including thresholds and the "unavailable for
  60 s" timing; severity ordering and counting.
- Existing filter-alert tests move to the shared helper.
- Settings: each threshold and per-rule off switch is honored; °F installs convert temperature bands.
- Acknowledge: hidden until the value hash changes; tool-list dot reflects unacknowledged problems.

## Thresholds

Defaults are as in the table; all are adjustable in the extension settings under a "Warnings" group,
and each rule can be turned off:

| Setting key                | Default                                 |
| -------------------------- | --------------------------------------- |
| `warn.batteryLow`          | 15 (%)                                  |
| `warn.batteryCritical`     | 5 (%)                                   |
| `warn.doorOpenMinutes`     | 15                                      |
| `warn.plugOffWatts`        | 5                                       |
| `warn.tempMin` / `tempMax` | 10 / 35 (°C, converted for °F installs) |
| `warn.tempJump`            | 4 (°C per 30 min)                       |
| `warn.unavailableSeconds`  | 60                                      |

## Decisions

- Thresholds are settings with the defaults above (not hard-coded).
- A problem the user has seen can be acknowledged: in the problem popover, `A` hides that problem until
  its value changes again (stored per entity + rule + value hash). Filter reset stays the real action.
- The tool icon in the omnibar result / tool list carries a small dot when any problem is active, so
  problems are noticeable before opening the tool.
- Problems are computed in the backend (it has history and live state) and sent with the entity.
