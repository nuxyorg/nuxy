# Beaver

> Lists the video and audio the Beaver browser extension finds in your tabs, and downloads what you pick through Video Downloader.

**Type:** `tool`  
**Version:** 1.1.0  
**ID:** `com.nuxy.beaver`  
**Permissions:** `storage`, `network`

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
| Space        | Format list: mark one video, any audio tracks and subtitles     |
| Shift+Enter  | Download audio only                                             |
| Ctrl+T       | Next audio track (cycles through "none")                        |
| Ctrl+Shift+C | Copy the media URL                                              |
| Delete       | Remove the row                                                  |
| Backspace    | Leave the format list                                           |
| Ctrl+C       | Copy the pairing code (empty omnibar)                           |
| Ctrl+R       | Re-pair (Enter confirms, Delete cancels)                        |

Typing in the omnibar filters by title, host and file name.

Rows repeat the tab title only when the media has its own title; otherwise they show the file name (direct files) or kind and quality. The window has three panels: tabs, the media (or format) list, and the selected row's preview with its details (type, quality, size, duration, audio track, host, file). Previews: images and the media's cover thumbnail as pictures, subtitles and text files (`text/*`, JSON/XML mime or `.txt`, `.vtt`, `.srt`, … extension) as their first 64 KB. Once a download starts, Nuxy switches to **Download Manager**, which shows the cover as the job's thumbnail.

### Examples

- A video page plays an HLS stream → the tab appears with an `HLS` row → Enter lists the qualities → the first entry, **Best video + audio**, downloads like yt-dlp's default (`bv*+ba/b`).
- In the format list, Space on a video-only format, on one or more audio-only formats and on subtitles (listed after the formats), then Enter → yt-dlp downloads them and puts everything into one `.mkv` (several audio streams, embedded subtitles). One video + one audio without subtitles stays `.mp4`. Subtitle renditions are folded into their video row (`N subtitles`). The subtitles section also lists the subtitle files the page loaded (tagged “from page”); marked ones are downloaded after the video and muxed in with ffmpeg. While the job runs, Download Manager shows each downloaded file as a linked part under the output, with one progress section per part; once merged, the parts disappear and only the output stays. Removing any of them removes the whole group.
- A page has separate video and audio streams → the row shows the audio track → Enter downloads both and merges them with ffmpeg.

---

## Settings

None. Download folder and extra yt-dlp arguments are Video Downloader settings.

---

## Permissions

| Permission | Why                                                                          |
| ---------- | ---------------------------------------------------------------------------- |
| `storage`  | Pairing key (`pairing.json`) and tab list (`tabs.json`, no cookies/headers). |
| `network`  | Previews: images, covers and text (≤ 8 MB / 64 KB).                          |

Calls Video Downloader (`getFormats`, `downloadMedia`) through `core.extensions.invoke` (`capabilities.caller`).

---

## Security

- Packets are AES-256-GCM encrypted with the pairing key; the path is bound as additional data. Unknown keys, failed authentication, packets older than ±5 minutes, replayed IVs and malformed packets are rejected and logged with path and reason only.
- Cookies and headers stay in memory only, per media item and from that item's own packet (never written to `tabs.json`). The tab list itself is restored after a reload. A tab is forgotten on `tab-closed` or after 30 minutes without a packet; at most 500 media per tab.
- The frontend never receives cookies, headers or full URLs (only on an explicit "copy URL"). Previews are fetched by the backend and sent as `data:` URLs or text; the cookie and the media's own headers go only to the media host, never to a cover on another host.
- Background packets never start a download.

---

## Localization

`en`, `tr`, `ja`.

---

## Requirements

- Video Downloader with `yt-dlp` (and `ffmpeg` for separate audio).
- A `nuxy://` handler (`pnpm deeplink-handler:install` in a source checkout).
- The Beaver browser extension, 2.0.0 or newer.
