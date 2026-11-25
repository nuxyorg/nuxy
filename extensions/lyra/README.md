# Lyra

> Synced lyrics on the dynamic island, filled word by word as they are sung, with play/pause and skip for the playing player.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.lyra`  
**Permissions:** `media` `island` `network`

---

## Overview

Lyra follows the MPRIS player that is playing (Lyra, Spotify, a browser, …) and keeps the current lyric line on the island as a single line. Each word goes from dim to the theme's primary text color (white on dark themes) while it is sung. Clicking the line toggles play/pause; the buttons next to it skip back and forward. Opening the tool shows the whole lyrics with the same fill.

---

## Usage

| Where  | Action              | What it does                      |
| ------ | ------------------- | --------------------------------- |
| Island | Click the line      | Play / pause                      |
| Island | Buttons             | Previous · play/pause · next      |
| Tool   | `Enter`             | Play / pause                      |
| Tool   | `Ctrl+←` / `Ctrl+→` | Previous / next track             |
| Tool   | `Ctrl+I`            | Show or hide lyrics on the island |

The island needs the `nuxy-island@nuxyorg` GNOME Shell extension (`packaging/gnome/`). Without it the tool still works.

---

## Lyrics

1. The player's own lyrics (`xesam:asText`) when they are timed LRC.
2. Otherwise [LRCLIB](https://lrclib.net): exact match by title, artist, album and length, then a search with a cleaned title. Synced results must be within 4 s of the track length.

Enhanced LRC (`<mm:ss.xx>` word tags) gives exact word timings. Plain LRC lines get estimated word timings, weighted by word length. Results are cached per track while Nuxy runs.

---

## Settings

| Key            | Type   | Default | Description                                                    |
| -------------- | ------ | ------- | -------------------------------------------------------------- |
| `island`       | toggle | `true`  | Keep the current line on the island                            |
| `player`       | text   | _empty_ | MPRIS player to follow (e.g. `lyra`); empty follows any player |
| `lyricsSource` | select | `auto`  | `auto` (player, then LRCLIB), `player`, `lrclib`               |
| `offsetMs`     | text   | `0`     | Positive shows lyrics earlier, negative later                  |

---

## IPC Channels

| Channel        | Payload                                            | Returns     |
| -------------- | -------------------------------------------------- | ----------- |
| `state`        | —                                                  | `LyraState` |
| `control`      | `{ command: 'playPause' \| 'next' \| 'previous' }` | `boolean`   |
| `toggleIsland` | —                                                  | `boolean`   |

All channels are private (tool frontend only).
