# Home Assistant

> Browse and control Home Assistant entities from Nuxy — lights, switches, climate, covers, and more.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.home-assistant`  
**Permissions:** `network` `shell` (opens the HA web UI)

---

## Overview

Talks to your **Home Assistant** instance over the REST API. Devices (Tapo, climate/AC, locks, etc.) appear automatically if Home Assistant already integrates them — this extension does not talk to brands directly.

---

## Usage

1. In Home Assistant: **Profile → Security → Long-Lived Access Tokens** → create a token.
2. In Nuxy Settings, set **Home Assistant URL** and paste the token.
3. Open the **Home Assistant** tool, search entities, press Enter to toggle (or use domain-specific actions).

### Air conditioners

All climate (AC) entities are listed first, one full-width card each. Switches, lights and fans of the same device (entity id starting with the AC's id, e.g. `switch.salon_ac_display` for `climate.salon_ac`) are shown as **Controls** chips inside the AC card instead of as separate tiles.

### AC card

Two columns under a header:

- **Header**: name · mode, the AC's own switches as icons (display light, sound, do not disturb, purify — Enter toggles), power.
- **Left**: the gauge is the temperature control (Enter or click, then ←/→/↑/↓ or the mouse wheel; one `set_temperature` 600 ms after the last step; Enter/Esc done). Under it the fan levels and two icon buttons: **air-flow** (the icon shows what swings: both / vertical / horizontal, or a crosshair when fixed) and **AI motion wind** (the icon shows the current mode). Enter on air-flow opens its popover: arrows aim the fixed axes (no lock buttons; locks are keys), **V** / **H** lock or unlock the vertical / horizontal axis (lock = fixed, open = swing), **Shift+↑** / **Shift+↓** lock or unlock the vertical axis, **Shift+→** / **Shift+←** widen / narrow the horizontal swing (one column → the 3-wide side it sits in → all five; narrowing a 3-wide side locks onto its middle column), **←/→** move a 3-wide swing between the left and right side, **A** cycles the horizontal swing range, Esc closes. Enter on AI wind opens a list of the modes available now (plus Off): ↑/↓ move, Enter picks, Esc closes.
- **Right**: mode and **preset** lists side by side — only what works in the current mode (the device's own list when SmartThings Extras is installed). Enter on the active preset turns it off.
- **Under the body**: room / outdoor / humidity and air quality on one line.
- **Filter alert**: when the filter needs washing/replacing, a round orange icon sits in the gauge's bottom gap (while off, when the card is small, in the header before the switch icons). Enter opens a popover with the message and usage; Enter there presses Reset, Esc closes.
- **More settings** (SmartThings Extras): a settings list grouped by Cleaning, Sensing, Saving, Sleep, Air, Room — switches toggle, selects cycle, numbers edit with the arrows, buttons press. **M** shows every sensor reading.
- Off: the header plus a one-line "when turned on" summary and the readings.
- Reopening the tool shows the last known states at once; the first open shows the layout as a skeleton.

### Keyboard Shortcuts

| Key                    | Action                                                    |
| ---------------------- | --------------------------------------------------------- |
| `↑` `↓`                | Navigate entity list                                      |
| `Enter`                | Primary action (toggle / open / lock, etc.)               |
| `O`                    | Turn on / unlock / open                                   |
| `F`                    | Turn off / lock / close                                   |
| `+` `-`                | Warmer / cooler (AC detail, or compact climate tiles)     |
| `←` `→`                | Media: previous / next track when a player is selected    |
| `L`                    | Open the selected media player in Lyra                    |
| `V` `H` `A`            | Air-flow popover: lock vertical / horizontal, swing range |
| `R`                    | Refresh                                                   |
| `Ctrl+E`               | Edit layout (show/hide + Shift+arrows to move cards)      |
| `Ctrl+U` / Ctrl+K menu | Open the Home Assistant web UI in the browser             |

In **edit layout** mode: empty cells show as grey placeholders (focused empty cell shows `+`); Delete/Backspace removes the focused card; Enter on an empty cell opens the add picker; Shift+↑↓←→ slides the selected card; **S** / **M** cycle size / mode; Ctrl+Z undoes within the session. Climate defaults to 3×3; smaller sizes open the full card in a drill-in section. Esc closes the picker, then exits edit mode.

---

## Settings

| Key       | Type     | Default                                                                                            | Description                   |
| --------- | -------- | -------------------------------------------------------------------------------------------------- | ----------------------------- |
| `host`    | text     | `http://homeassistant.local:8123`                                                                  | HA base URL                   |
| `token`   | password | _(empty)_                                                                                          | Long-lived access token       |
| `domains` | text     | `light,switch,climate,cover,fan,lock,input_boolean,sensor,binary_sensor,scene,script,media_player` | Comma-separated domain filter |

`sensor` / `binary_sensor` are read-only tiles (sibling plug power folds onto the switch). Scenes/scripts run on Enter; media players play/pause on Enter.

While the tool is open (and briefly after omnibar lookups), the backend keeps a WebSocket to Home Assistant for live state. `R` forces a resync. If the socket cannot be upgraded, REST polling every 10 s is used instead.
