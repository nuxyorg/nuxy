# Handover — 2026-12-01

State at the end of this session, on branch `feat/motion-system`. The previous handover is
[`handover-2026-11-24.md`](handover-2026-11-24.md).

---

## 1. Last commits on the branch

| Commit    | What                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `9d11f26` | `feat(home-assistant)`: off-state filter in the header, round icon chrome   |
| `ddc0242` | `feat(home-assistant)`: filter alert in the header while the AC is off      |
| `928b957` | `fix(home-assistant)`: focus ring hugs round and bordered controls          |
| `c4bbd7f` | `feat(home-assistant)`: compact AC card with wind, filter, airflow popovers |
| `174c59f` | `fix(ui-default)`: gauge fill and secondary created in the SVG namespace    |

## 2. Not committed: Home Assistant work in progress

Files: `extensions/home-assistant/**` (17 modified, `utils/layout.ts` + `tests/layout.test.ts` new) and
`docs/changelog/2026-11-30.md` (new).

What it contains:

- **Sensors & plug power** — `sensor` / `binary_sensor` in the default domains (read-only), sibling
  sensors folded onto their switch/climate/light parent (`utils/related.ts`), plug tiles list Power,
  Energy Today/Month, Signal (kWh above 1000 Wh), detail tiles span two columns. Documented in the
  2026-11-30 changelog.
- **Layout edit mode** — `Ctrl+E`: grid with empty-cell placeholders, Enter shows/hides, `Shift+arrows`
  moves a card with iOS-style swap (no push), climate always reserves 3×3. Stored as `HaLayoutV1`
  (`utils/layout.ts`). **Not in the changelog yet.** Spec 07 replaces show/hide with remove/add.

Checked on 2026-12-01:

| Check              | Result                                                                                                                                                                                                                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm -C src test` | 8 100 / 8 100 tests pass; Vitest reports **6 unhandled rejections**, all from `extensions/shell/tests/controller.test.ts` ("IPC timeout" mock in _clears the loading state when the call fails_ leaks into _loads placeholder from kernel_). Not related to Home Assistant; shell is untouched in this diff. Still makes `pnpm test` exit non-zero. |
| `pnpm typecheck`   | clean                                                                                                                                                                                                                                                                                                                                               |
| `pnpm lint`        | 0 errors, 4 warnings: `querySelector` in `nuxy-tool-home-assistant.ts` lines 678, 710, 730, 813 (use `ref()` / `@query`)                                                                                                                                                                                                                            |
| Prettier           | HA code clean; `docs/changelog/2026-11-30.md` needs `prettier --write`                                                                                                                                                                                                                                                                              |

To finish before committing:

1. Fix the shell test leak (await/handle the rejected promise, or `mockRejectedValueOnce`).
2. Replace the 4 `querySelector` calls with refs.
3. Add the layout edit mode section to `docs/changelog/2026-11-30.md`, run Prettier on it.
4. `snapshot.json` in the repo root (55 bytes, `{"timestamp": …, "devices": []}`, from 2026-11-26) is a stray
   artifact — not ignored, not referenced. Delete it or add it to `.gitignore`; do not commit it.
5. Suggested commits: `feat(home-assistant): sensors and plug power on tiles`,
   `feat(home-assistant): layout edit mode`, then the changelog with them.

## 3. Specs written this session (no code yet)

`docs/plans/10-home-assistant/` (index in its `README.md`) and `docs/plans/11-lyra-media-player.md`.
Every open question is decided inside each spec (**Decisions** section); the owner asked for the
feature-rich version of everything, nothing dropped.

| #   | Spec                     | One line                                                                                                                                  |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | WebSocket transport      | `subscribe_entities` live state, reconnect/backoff, idle close; removes `refreshSeconds`. Starts with an SDK change (below).              |
| 02  | Connection status        | "Disconnected" chip replaces switches, dimmed last state, status-bar retry                                                                |
| 03  | Problem indicators (`!`) | One badge for all problems (filter, unavailable, battery, abnormal temp, door, plug); thresholds in settings; acknowledge with `A`        |
| 04  | Card sizes & modes       | 1×1 / 2×1 / 1×2, `switch` / `detail` / `both`; AC 3×3 / 2×2 / 2×1 / 1×1; media-player tile                                                |
| 05  | Section navigation       | Drill-in panels instead of inline expand; Esc returns to the same focus; nested breadcrumbs                                               |
| 06  | Sparklines & history     | 24 h / 7 d / 30 d, `<nuxy-sparkline>` + `<nuxy-line-chart>` in ui-default, abnormal temp feeds 03                                         |
| 07  | Edit mode: remove / add  | Remove + `+` on empty cells with an add picker; full undo/redo                                                                            |
| 08  | Omnibar commands         | `salon ac 22`, `lamba 40%`, scenes, media, covers; no deeplinks                                                                           |
| 09  | Domain controls          | Light brightness/temp/color, scenes & scripts (with field forms), cover position/tilt                                                     |
| 11  | Lyra as the media player | Active lyric line held at 45 %, ↑/↓ manual scroll with auto-resume, line motion, HA media players as a source, `open-tool` renderer event |

Suggested order: 01 → 02 → 03 → 05 → 09 → 04 → 07 → 06 → 08 → 11.

### Findings that shape the specs

- **Broadcast is half-built.** `core.ipc.broadcast` exists in the worker API and the main process sends
  `ext:broadcast` to every window (`src/electron/spawn/host-handlers.ts`), but nothing in preload listens,
  and the channel is not namespaced by extension (spoofable). Spec 01 adds the sender's extId from the
  worker plus `window.core.ipc.on(extId, channel, handler)`.
- **No frontend API opens another tool.** Only deeplinks, notifications and island rows take
  `openTool`. Spec 11 adds an internal `open-tool` renderer event.
- **Lyra centering bug cause:** `nuxy-tool-lyra.ts` uses `smoothScrollIntoViewIfNeeded`, so the line only
  moves when it leaves the viewport.

### Owner's decisions (do not revisit)

- No Home Assistant deeplinks (security surface for physical devices).
- No favorites / pinning.
- Every Home Assistant problem is shown with the `!` badge; disconnected uses the chip instead.
- TDD per `CLAUDE.md`: tests listed in each spec are written first.

## 4. Next step

Finish section 2 and commit, then start spec 01 with the SDK broadcast change (tests first in
`host-handlers.test.ts` and the preload).
