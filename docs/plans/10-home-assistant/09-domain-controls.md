# 09 — Domain controls: lights, scenes & scripts, covers

## Goal

Beyond on/off: dim lights and change their color temperature, run scenes and scripts, set cover
position. Omnibar commands (08) and card sizes (04) build on this.

## Lights

- Capabilities from `supported_color_modes`: `onoff`, `brightness`, `color_temp`, `hs`/`rgb`/`xy`.
- Card: brightness shown as a fill bar along the card bottom (all sizes) and `%` next to the state.
- Edit interaction (same pattern as the AC gauge): `Enter` on the brightness target enters adjust mode;
  `←/→` ±5 %, `Shift+←/→` ±1 %, `↑/↓` color temperature (warmer/cooler) when supported; one
  `light.turn_on` 400 ms after the last step; `Enter`/`Esc` leave adjust mode. Number keys `1`–`9`/`0`
  jump to 10–90 % / 100 %.
- Color (when `hs`/`rgb`/`xy`): `C` opens a popover with a preset swatch row (8 colors + "white") and the
  color-temperature slider; ←/→ choose, Enter applies.
- Light groups (`entity_id` attribute) show member count; drill-in (05) lists members with their own
  controls.

## Scenes & scripts

- Domains `scene` and `script` are added to the default domain allowlist.
- Card: icon + name; Enter runs (`scene.turn_on` / `script.turn_on`). A short confirmation
  (checkmark morph, `--motion-duration-moderate`) replaces the busy spinner; scripts that are running
  (`state: on`) show a spinner and `Enter` stops them (`script.turn_off`).
- Scripts with `fields`: Enter opens a small form in a section view (05) with one row per field
  (number → arrows, select → cycle, text → input); `Ctrl+Enter` runs.

## Covers

- Position (`current_position`) shown as a vertical fill; `Enter` enters adjust mode like lights:
  `↑/↓` ±10 %, `Shift` ±1 %, one `set_cover_position` 400 ms after the last step.
- Tilt (`current_tilt_position`) with `←/→` in adjust mode when supported.
- `O`/`F`/`S` keep open/close/stop.

## Tests

- `domains.test.ts`: capability detection per color mode, service payloads (brightness_pct,
  color_temp_kelvin, hs_color), cover position/tilt payloads, script stop when running.
- `controller.test.ts`: debounce of adjust mode (one call after last step), number-key jumps, script
  field form validation.

## Decisions

- Brightness/position steps debounce at 400 ms (AC uses 600 ms because the unit beeps per command).
- Color picker uses presets + temperature only (no free hue wheel): keyboard-friendly and covers real use.
