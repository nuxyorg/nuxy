# 11 — Lyra as the media player (+ lyrics scrolling)

Spec only. Instead of adding a separate Home Assistant `media_player` tile, Lyra becomes the one media
surface: it already follows MPRIS players and shows synced lyrics.

## A. Lyrics view: keyboard scrolling & centering

### Current state

`nuxy-tool-lyra.ts` calls `smoothScrollIntoViewIfNeeded(activeLine, { block: 'center' })` — "if needed"
means the active line only moves when it leaves the viewport, so it drifts to the bottom and jumps.
Line changes only animate `color`.

### Behavior

- **Follow mode** (default): the active line is always kept at ~45 % of the viewport height (optical
  center, a bit above middle). Every line change scrolls smoothly with
  `--motion-duration-moderate` + `--motion-ease-standard`; the scroll is continuous, never a jump.
- Line transition animation:
  - active line: scale 1 → 1.04, opacity 1, color fills word by word (unchanged);
  - previous line: fades to the past-line opacity and scales back;
  - lines further away: opacity falls off with distance (e.g. 1, .6, .4, .3) so focus is obvious;
  - reduced motion: no scale, instant scroll, opacity only.
- **Manual scroll**: `↑` / `↓` scroll by one line, `PageUp` / `PageDown` by a screen. This leaves follow
  mode; a small "`.` Back to current line" hint appears in the status bar. `.` (or `Home`) resumes
  follow mode (Enter stays play/pause); follow also resumes on its own 4 s after the last manual scroll.
- Mouse wheel behaves like manual scroll.

### Tests

- Pure helper `targetScrollTop(lineTop, lineHeight, viewportHeight, anchor=0.45)` and the follow /
  manual / auto-resume state machine (fake timers).

## B. Home Assistant media players inside Lyra

### Behavior

- Lyra's player sources: MPRIS (today) + Home Assistant `media_player` entities (when the Home Assistant
  extension is configured). Uses a public IPC channel on Home Assistant (`media.list`, `media.control`,
  `media.state`) via `core.extensions.invoke` — Lyra never gets the HA token.
- Player picker: `Ctrl+P` (or a status-bar action) lists available players (MPRIS + HA, with source
  icon); default stays "the one that is playing".
- For HA players: title/artist/album/duration/position come from entity attributes
  (`media_title`, `media_artist`, `media_duration`, `media_position` + `media_position_updated_at` for
  interpolation). Lyrics lookup is the same LRCLIB pipeline.
- Controls: play/pause, next/prev (existing keys), volume `Ctrl+↑/↓` (both sources where supported).
- Island works the same for HA players.
- Manifest: Lyra declares `caller` capability for `com.nuxy.home-assistant`; Home Assistant declares the
  `media.*` channels public. Optional dependency: Lyra works unchanged when Home Assistant is absent.

### Tests

- Lyra: source merge & "playing first" selection; position interpolation from `media_position_updated_at`.
- Home Assistant: `media.*` channels map to `media_player.*` services; non-media entities rejected.
- Shell: `open-tool` event opens the tool with `context`; unknown tool ids are ignored.
- Player bar renders for tracks without lyrics.

## Decisions

- Resume follow: `.` or `Home` (Enter stays play/pause), plus auto-resume 4 s after the last manual
  scroll.
- Home Assistant keeps a media-player tile (spec 04); its `L` key opens Lyra focused on that player.
- Opening another tool from a frontend: there is no API for it today (only deeplinks, notifications and
  island rows take `openTool`). Add a renderer event `open-tool` `{ toolId, query? , context? }` to
  `NuxyRendererEventMap`, handled by the shell's tool controller. It is renderer-internal (not reachable
  from outside Nuxy), so it adds no external trigger surface. Lyra reads `context.player` to preselect.
- HA media state reaches Lyra via the public broadcast channel `media.state` from spec 01's SDK change,
  so Lyra does not poll Home Assistant.
- Lyra also shows a small player bar (artwork, title, position, volume) above the lyrics, for both MPRIS
  and HA players; tracks without lyrics show the player bar with "No lyrics found" instead of an empty
  page.
