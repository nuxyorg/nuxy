# qBittorrent

> Browse and control a local qBittorrent Web UI from Nuxy — search torrents, pause/resume, and add magnets via deeplink.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.qbittorrent`  
**Permissions:** `network` `clipboard` `shell`

---

## Overview

Talks to your **qBittorrent Web UI** (default `http://localhost:8080`) over the HTTP API. The desktop qBittorrent app still does the downloading; this extension is the launcher front door — list torrents, paste a magnet or `.torrent` URL into the omnibar, and accept handoffs from Nyaa/Stremio via `nuxy://qbittorrent/add?url=…`.

---

## Extension Type

### `tool`

Appears in the Nuxy tool list. Activate it from the shell, then search or paste links in the omnibar.

---

## Usage

### Activation

Select **qBittorrent** from the tool list. Configure Web UI host and credentials in Settings first if the empty state shows a connection error.

### Keyboard Shortcuts

| Key      | Action                                      |
| -------- | ------------------------------------------- |
| `↑` `↓`  | Navigate torrent list                       |
| `Enter`  | Primary action on selection / confirm add   |
| `C`      | Copy magnet / link for the selected torrent |
| `O`      | Open save path                              |
| `R`      | Recheck / reannounce (context-dependent)    |
| `Delete` | Remove torrent (confirm as prompted)        |
| `L`      | Speed limit (↓/↑) for the selected torrent  |
| `Ctrl+L` | Global speed limit (↓/↑)                    |

In the speed-limit panel, `↑` `↓` pick the download or upload row, `←` `→` step through presets, `Space` opens the preset list, and a value typed in the omnibar (`500` / `500k` = 500 KB/s, `2m`, `0` = unlimited) sets the focused row. `Enter` saves, `Esc` cancels.

### Examples

**Example 1 — Paste a magnet:**  
With the tool open, paste `magnet:?xt=urn:btih:…` into the omnibar → press Enter to add via Web UI.

**Example 2 — Deeplink from another extension:**  
Nyaa / Stremio call `nuxy://qbittorrent/add?url=<encoded-magnet>` when “Add via qBittorrent” is available. These handoffs are `internal` deeplinks and are added right away (unless `confirmDeeplinks` is `always`).

**Example 3 — OS magnet click:**  
After installing the Linux MIME handler (below), a browser magnet link opens Nuxy, which forwards the URL to this extension. This is an `external` deeplink: with the default `confirmDeeplinks` setting the torrent waits at the top of the tool until you press **Enter** (add) or **Delete** (discard).

**Several links at once:** `url` may hold one link per line. Each line must be a magnet link with a BitTorrent info hash (`xt=urn:btih:…` / `urn:btmh:…`), an http(s) `.torrent` URL or a local `file:///….torrent`; other lines are skipped and reported, never sent to qBittorrent.

---

## Settings

Settings are accessible from the Nuxy **Settings** tool.

| Key                | Type     | Default                 | Description                                                                                              |
| ------------------ | -------- | ----------------------- | -------------------------------------------------------------------------------------------------------- |
| `host`             | text     | `http://localhost:8080` | qBittorrent Web UI base URL                                                                              |
| `authMethod`       | select   | `credentials`           | `credentials` (user/pass) or `apikey` (Bearer)                                                           |
| `username`         | text     | _(empty)_               | Web UI username (credentials mode)                                                                       |
| `password`         | password | _(empty)_               | Web UI password (credentials mode)                                                                       |
| `apiKey`           | text     | _(empty)_               | Bearer token when behind a reverse proxy                                                                 |
| `confirmDeeplinks` | select   | `external`              | Ask before adding torrents opened by a deeplink: `external` (links from outside Nuxy), `always`, `never` |

---

## OS magnet / `.torrent` handler (Linux)

The extension does **not** register itself as the system BitTorrent client automatically. Nuxy only receives magnets when something delivers `nuxy://qbittorrent/add?url=…` (or a raw magnet that argv maps to that deeplink).

### One-time install (repo checkout)

From the Nuxy repo root (with deps installed):

```bash
pnpm torrent-handler:install
```

This writes `~/.local/share/applications/nuxy-torrent.desktop`, points `xdg-mime` at it for `x-scheme-handler/magnet` and `application/x-bittorrent`, and uses [`scripts/nuxy-torrent-open.mjs`](../../scripts/nuxy-torrent-open.mjs) to percent-encode the target and either:

1. send `open:nuxy://qbittorrent/add?url=…` to the control socket (`$XDG_RUNTIME_DIR/nuxy.sock`) if Nuxy is running, or
2. cold-start Electron with `--open=…`.

Manual smoke test:

```bash
pnpm torrent-open 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Test'
# or
xdg-open 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Test'
```

### Browsers that ignore xdg-mime

Firefox / Zen keep their own protocol table (`handlers.json`). If magnets still open desktop qBittorrent after `xdg-mime` is correct:

1. Confirm OS default: `xdg-mime query default x-scheme-handler/magnet` → `nuxy-torrent.desktop`
2. In the browser: set magnet to **use system default**, or clear the remembered `qbittorrent %u` helper and choose Nuxy / system once with “Always”
3. Restart the browser after changing `handlers.json`

### Requirements for handoff to succeed

- Nuxy running (or cold-startable via the wrapper)
- This extension installed and Web UI reachable with valid settings
- Magnets and `https://…/*.torrent` URLs work via WebUI `urls=`; bare local `.torrent` files as `file://` may be rejected by qBittorrent’s API

A future opt-in Settings toggle + host API could install the MIME handler when the extension is enabled; until then use `pnpm torrent-handler:install`.

---

## Permissions

| Permission  | Used for                                     |
| ----------- | -------------------------------------------- |
| `network`   | qBittorrent Web UI HTTP API                  |
| `clipboard` | Copying magnets / links                      |
| `shell`     | Opening save paths / related desktop actions |

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

---

## Platform & Environment

| Platform        | Supported | Notes                                                            |
| --------------- | --------- | ---------------------------------------------------------------- |
| Linux (X11)     | Yes       | MIME helper scripts target Linux                                 |
| Linux (Wayland) | Yes       | Same Web UI path; MIME install is identical                      |
| macOS           | Partial   | Web UI works; `torrent-handler:install` is Linux/`xdg-mime` only |

Requires a running **qBittorrent** instance with **Web UI** enabled.

---

## Requirements

| Requirement | Notes                                         |
| ----------- | --------------------------------------------- |
| qBittorrent | Web UI enabled (Tools → Options → Web UI)     |
| Network     | Host machine must reach the configured `host` |

---

## Cross-Extension Integration

| Direction | Mechanism                              | Detail                                                                     |
| --------- | -------------------------------------- | -------------------------------------------------------------------------- |
| Inbound   | Deeplink `nuxy://qbittorrent/add?url=` | Public IPC `add` / tool open with encoded magnet or http(s) `.torrent` URL |
| Inbound   | Public IPC `getStatus` / `add`         | Used by Nyaa (and similar) to probe readiness and add torrents             |
| Outbound  | —                                      | Does not call other extensions                                             |

---

## Manifest Reference

See [`manifest.json`](./manifest.json) for `ipc.public`, `deeplinks`, and entry points.
