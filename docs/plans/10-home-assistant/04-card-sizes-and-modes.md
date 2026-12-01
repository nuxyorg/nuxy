# 04 — Card sizes & display modes

## Goal

Cards should fit what the user wants to see. A P115 plug may be just a switch, just its power
readings, or both; and it may take 1×1, 1×2 or 2×1 cells.

## Model

Extend `HaLayoutItem` (layout v1 → v2, migration: v1 items get the domain default):

```ts
interface HaLayoutItem {
  col: number
  row: number
  size?: '1x1' | '1x2' | '2x1' // w×h; AC keeps its fixed 3×3
  mode?: 'switch' | 'detail' | 'both' // only for entities with a switch and related metrics
}
```

`footprint(entity, item)` reads `size` instead of returning a constant for non-climate entities.

## Modes (switch-like entities with related metrics: plugs, lights with power)

| Mode     | Shows                                                           | Enter                                      |
| -------- | --------------------------------------------------------------- | ------------------------------------------ |
| `switch` | name, icon, on/off                                              | toggle                                     |
| `detail` | name, readings (power, today, month…), sparkline if size allows | open detail panel (05)                     |
| `both`   | name, switch, readings                                          | toggle; `→`/Tab to reach the detail target |

Read-only sensors only have `detail`. Default: `both` for plugs with metrics, `switch` otherwise.

## Sizes

| Size | switch                        | detail                              | both                                 |
| ---- | ----------------------------- | ----------------------------------- | ------------------------------------ |
| 1×1  | icon + name + switch          | name + primary reading (big number) | switch + primary reading             |
| 2×1  | wide: name left, switch right | left like 1×1 detail + right spark  | left like 1×1 both + right sparkline |
| 1×2  | tall: icon top, switch bottom | primary + 24 h sparkline (06)       | switch, primary, sparkline           |

Primary reading = power for plugs, value for sensors. Text truncates with ellipsis; never wraps into
the next row. Content that does not fit a size is dropped, never shrunk below the type scale.

## Changing mode / size

- In edit mode (07) on a focused card: `S` cycles size (1×1 → 2×1 → 1×2), `M` cycles mode.
  The card animates to the new footprint (FLIP). Growing into neighbours **pushes** them into free
  cells (iOS-style). If the grown card cannot fit the columns, or there is nowhere to put a
  displaced neighbour, the change is refused with a short shake and a toast.
- Status bar shows `S Size` and `M Mode` hints while in edit mode.

## Tests

- `layout.test.ts`: v1 → v2 migration, footprint per size, resize refused on collision / edge,
  resize swaps like a move.
- `card-content.test.ts` (pure): which fields render for each (mode × size × entity kind).
- Climate sizes: `+`/`-` work on 1×1/2×1; Enter pushes the full card view; 3×3 reservation only at 3×3.
- Media tile: key map (Enter / ← / → / `L`) calls the right services or opens Lyra.

## Climate sizes

The AC also gets sizes; 3×3 stays the default.

| Size | Shows                                                                                   | Enter               |
| ---- | --------------------------------------------------------------------------------------- | ------------------- |
| 3×3  | today's full card                                                                       | (unchanged)         |
| 2×2  | gauge (temperature control), mode icon, power, problem badge; fan + presets in drill-in | gauge edit          |
| 2×1  | current → target temperature, mode, power switch, `+`/`-` keys work                     | open full card view |
| 1×1  | target temperature + power; `+`/`-` work                                                | open full card view |

"Open full card view" pushes a section view (05) that renders the full 3×3 card at panel size, so every
control stays reachable from small cards. The 3×3 footprint reservation for on/off applies only to the
3×3 size.

## Media player tile

`media_player` entities get a card (2×1 default; 1×1 and 2×2 allowed): artwork, title, artist, a
progress line, play/pause. Enter = play/pause, `→` = next, `←` = previous, `L` opens Lyra on that player
(spec 11).

## Decisions

- AC gets sizes (table above); 3×3 default.
- Defaults per kind: plug with metrics `both` 2×1; plain switch/light `switch` 1×1; sensor `detail` 1×1;
  sensor with history `detail` 1×2; media player 2×1; AC 3×3.
- Size and mode changes use the same FLIP motion as moving cards.
