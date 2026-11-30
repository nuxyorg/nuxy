# Home Assistant — spec set (2026-12-01)

All open questions are decided (see each spec's **Decisions**). Each file is one feature and can land on its own unless
the dependency column says otherwise. TDD applies to every item (tests listed per spec).

**Done:** 01–09 + [Lyra 11](../11-lyra-media-player.md) (follow-scroll, HA players, Ctrl+P, player bar, open-tool). Soft follow-ups only: HA area registry for true area-based add-all (domain grouping ships today), and Spec 11’s volume on `Ctrl+↑/↓` (players keep those keys; volume is `Ctrl+Shift+↑/↓` on HA sources).

| #   | Spec                                                             | Effort | Depends on                                    |
| --- | ---------------------------------------------------------------- | ------ | --------------------------------------------- |
| 01  | [WebSocket transport](01-websocket.md)                           | L      | SDK: frontend broadcast listener (part of 01) |
| 02  | [Connection status](02-connection-status.md)                     | S      | 01 (works on REST too, simpler on WS)         |
| 03  | [Problem indicators (`!`)](03-problem-indicators.md)             | M      | — (06 adds the temperature rule)              |
| 04  | [Card sizes & display modes](04-card-sizes-and-modes.md)         | L      | 05 (small cards open the full card view)      |
| 05  | [Section navigation (drill-in panels)](05-section-navigation.md) | M      | —                                             |
| 06  | [24 h sparklines & history](06-sparklines-history.md)            | M      | 01 (live append), 05 (detail panel)           |
| 07  | [Edit mode: remove / add](07-edit-mode-add-remove.md)            | M      | 04 (size picker in the add flow)              |
| 08  | [Omnibar commands](08-omnibar-commands.md)                       | M      | 09                                            |
| 09  | [Domain controls: lights, scenes, covers](09-domain-controls.md) | M      | 05 (script forms, light groups)               |

Related, outside this extension: [Lyra as the media player](../11-lyra-media-player.md).

## Explicitly out of scope

- **Deeplinks** for Home Assistant (no `nuxy://home-assistant/...`): avoids a remote trigger surface for
  physical devices.
- **Favorites / pinning**: layout already decides what is on screen.

## Suggested order

01 → 02 → 03 → 05 → 09 → 04 → 07 → 06 → 08, then Lyra (11). WebSocket first because live state changes how pending,
refresh and history are written; 05 before 04 because small cards rely on drill-in for their details; 09 before 08 because the
omnibar commands call its brightness/position services.

## Conventions shared by all specs

- Keyboard first: every action reachable by keys; nothing mouse-only (see project memory / EXTENSION_GUIDE).
- No row/tile is selected while the omnibar has focus; ↓ hands focus to the grid.
- Motion uses the motion tokens (`--motion-duration-*`, `--motion-ease-*`) and honors `prefers-reduced-motion`.
- All new strings go through `locales/{en,tr,ja}.json`.
- README and a `docs/changelog/` entry are updated with each spec that lands.
