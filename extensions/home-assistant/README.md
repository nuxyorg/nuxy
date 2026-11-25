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

### Keyboard Shortcuts

| Key                    | Action                                        |
| ---------------------- | --------------------------------------------- |
| `↑` `↓`                | Navigate entity list                          |
| `Enter`                | Primary action (toggle / open / lock, etc.)   |
| `O`                    | Turn on / unlock / open                       |
| `F`                    | Turn off / lock / close                       |
| `+` `-`                | Climate warmer / cooler                       |
| `R`                    | Refresh                                       |
| `Ctrl+U` / Ctrl+K menu | Open the Home Assistant web UI in the browser |

---

## Settings

| Key              | Type     | Default                                             | Description                     |
| ---------------- | -------- | --------------------------------------------------- | ------------------------------- |
| `host`           | text     | `http://homeassistant.local:8123`                   | HA base URL                     |
| `token`          | password | _(empty)_                                           | Long-lived access token         |
| `domains`        | text     | `light,switch,climate,cover,fan,lock,input_boolean` | Comma-separated domain filter   |
| `refreshSeconds` | select   | `0`                                                 | Auto-refresh while tool is open |

Widen `domains` (e.g. add `media_player,script`) to show more entity types. First-class actions ship for the default domains; others list as state-only unless they support toggle.
