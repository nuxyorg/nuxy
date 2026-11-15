# Beaver

> Lists the video and audio the Beaver browser extension finds in your tabs, and downloads what you pick through Video Downloader.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.beaver`  
**Permissions:** `storage`

---

## Overview

The Beaver browser extension (Chrome/Edge/Brave and Firefox) watches the pages you visit and sends the media it finds to Nuxy as encrypted background `nuxy://` links. This tool lists that media per browser tab. Nothing is downloaded until you press Enter; the download itself runs in **Video Downloader** (yt-dlp + ffmpeg) with the page's cookies and headers, and its progress shows in **Download Manager**.

---

## Extension Type

### `tool`

Appears in the Nuxy tool list. Media arrives in the background (the window never opens for it); open the tool to see and download it.

---

## Usage

### Activation

1. Register Nuxy's link handler once (source checkout): `pnpm deeplink-handler:install`.
2. Open **Beaver** and press **Ctrl+C** to copy the pairing code (`beaver1:…`).
3. In the browser, click the Beaver icon, paste the code, press **Pair**, then **Connect to Nuxy** and tick **Always allow**.

### Keyboard Shortcuts

| Key          | Action                                                          |
| ------------ | --------------------------------------------------------------- |
| ↑ ↓          | Move in the focused list                                        |
| ← →          | Switch between tabs and media (empty omnibar)                   |
| Enter        | Stream: show formats · format: download · direct file: download |
| Shift+Enter  | Download audio only                                             |
| Ctrl+T       | Next audio track (cycles through "none")                        |
| Ctrl+Shift+C | Copy the media URL                                              |
| Delete       | Remove the row                                                  |
| Backspace    | Leave the format list                                           |
| Ctrl+C       | Copy the pairing code (empty omnibar)                           |
| Ctrl+R       | Re-pair (Enter confirms, Delete cancels)                        |

Typing in the omnibar filters by title, host and file name.

### Examples

- A video page plays an HLS stream → the tab appears with an `HLS` row → Enter lists the qualities → Enter downloads.
- A page has separate video and audio streams → the row shows the audio track → Enter downloads both and merges them with ffmpeg.

---

## Settings

None. Download folder and extra yt-dlp arguments are Video Downloader settings.

---

## Permissions

| Permission | Why                                                  |
| ---------- | ---------------------------------------------------- |
| `storage`  | The pairing key (`pairing.json`, owner-only `0600`). |

Calls Video Downloader (`getFormats`, `downloadMedia`) through `core.extensions.invoke` (`capabilities.caller`).

---

## Security

- Packets are AES-256-GCM encrypted with the pairing key; the path is bound as additional data. Unknown keys, failed authentication, packets older than ±5 minutes, replayed IVs and malformed packets are rejected and logged with path and reason only.
- Cookies and headers stay in memory, per media item and from that item's own packet. A tab is forgotten on `tab-closed` or after 30 minutes without a packet; at most 500 media per tab.
- The frontend never receives cookies, headers or full URLs (only on an explicit "copy URL").
- Background packets never start a download.

---

## Localization

`en`, `tr`, `ja`.

---

## Requirements

- Video Downloader with `yt-dlp` (and `ffmpeg` for separate audio).
- A `nuxy://` handler (`pnpm deeplink-handler:install` in a source checkout).
- The Beaver browser extension, 2.0.0 or newer.
