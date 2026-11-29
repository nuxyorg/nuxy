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
- **Left**: the gauge is the temperature control (Enter or click, then ←/→/↑/↓ or the mouse wheel; one `set_temperature` 600 ms after the last step; Enter/Esc done). Under it the fan levels and the **air-flow** button (`Fixed` / `Swing` / `Vertical` / `Horizontal`). Enter opens the air-flow popover: arrows aim the fixed axes, **V** / **H** lock or unlock the vertical / horizontal axis (lock = fixed, open = swing), **A** cycles the horizontal swing range, Esc closes. Below: room / outdoor / humidity and air quality.
- **Filter alert**: when the filter needs washing/replacing, a full-width bar under the body (arrow keys reach it from modes/presets or More; Enter presses Reset).
- **Right**: mode cards, **preset** cards and **AI wind** cards — only what works in the current mode (the device's own list when SmartThings Extras is installed). Enter on the active preset / wind card turns it off.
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
| `+` `-`                | Warmer / cooler (in an AC card)                           |
| `V` `H` `A`            | Air-flow popover: lock vertical / horizontal, swing range |
| `R`                    | Refresh                                                   |
| `Ctrl+U` / Ctrl+K menu | Open the Home Assistant web UI in the browser             |

---

## Settings

| Key              | Type     | Default                                             | Description                     |
| ---------------- | -------- | --------------------------------------------------- | ------------------------------- |
| `host`           | text     | `http://homeassistant.local:8123`                   | HA base URL                     |
| `token`          | password | _(empty)_                                           | Long-lived access token         |
| `domains`        | text     | `light,switch,climate,cover,fan,lock,input_boolean` | Comma-separated domain filter   |
| `refreshSeconds` | select   | `0`                                                 | Auto-refresh while tool is open |

Widen `domains` (e.g. add `media_player,script`) to show more entity types. First-class actions ship for the default domains; others list as state-only unless they support toggle.
