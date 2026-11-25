<!-- cspell:words imagemagick lanczos libmp libopus libvorbis libvpx nautilus noext pdftoppm poppler webp avif m4a -->

# File Converter

> Paste a file, a path, or an image with Ctrl+V and convert it locally — images, audio, video, and PDF pages — with a live preview on the right. Nothing is uploaded.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.file-converter`  
**Permissions:** `fs` `shell` `clipboard`

---

## Overview

Most “converters” mean a website: your file leaves the machine, sits in someone else’s temp storage, and comes back as a download. File Converter does the opposite.

You copy something (a Finder/Nautilus file, a path from the terminal, a screenshot), open the tool, press **Ctrl+V**, pick a target format on the left, and convert with the binaries already on your system (`magick` / `convert`, `ffmpeg`, `pdftoppm`). The right panel shows what you pasted — image thumb, PDF first page, audio/video metadata, or a text snippet — then updates to the result when conversion finishes.

---

## Extension Type

### `tool`

Opens from the shell tool list. Input is **Ctrl+V only** in this MVP (no drop zone, no file picker). The layout is a two-panel tool: **Convert to** list on the left, **Preview** + properties on the right.

---

## Usage

### Activation

Select **File Converter** (or type `convert`, `converter`, `webp`, `ffmpeg`, `dönüştür`). With an empty clipboard tip on screen, copy something and press **Ctrl+V**.

### What Ctrl+V accepts

| Clipboard content                        | What happens                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| File-manager copy (Nautilus / URI list)  | Uses the first existing path via `core.clipboard.readFiles()`             |
| Absolute / `~/` / `file://` path as text | Validates with `fileExists`, then loads that file                         |
| Raster image / screenshot                | Writes a temp PNG under a private temp dir, marks it as clipboard-sourced |
| Empty / unrelated text                   | Toast: clipboard has no file, path, or image                              |

### Layout

| Pane  | Contents                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------- |
| Left  | Target formats for the detected family (PNG→WebP, WAV→MP3, MP4→GIF, PDF→PNG, …)                   |
| Right | Preview stage (image / PDF page / icon + name / text snippet) + property rows (name, type, size…) |

After a successful convert, the banner shows the output path and the preview switches to the **result** when that format can be previewed.

### Keyboard Shortcuts

| Key          | Action                                   |
| ------------ | ---------------------------------------- |
| `Ctrl` `V`   | Paste from clipboard (always while open) |
| `↑` `↓`      | Move through target formats              |
| `Enter`      | Convert the selected target              |
| Double-click | Convert that target                      |
| `Ctrl` `O`   | Reveal the output folder                 |
| `Ctrl` `C`   | Copy the output path (after a convert)   |
| Menu         | Copy file / Install missing binary       |

### Output location

| Source                       | Output directory                                             |
| ---------------------------- | ------------------------------------------------------------ |
| Real file on disk            | Same folder as the source (`photo.webp` next to `photo.png`) |
| Clipboard screenshot / image | `~/Downloads` (or `xdg-user-dir DOWNLOAD`)                   |

Names collide safely: `photo.webp`, then `photo-2.webp`, …

### Required system tools

| Family        | Binary                                       | Typical package         |
| ------------- | -------------------------------------------- | ----------------------- |
| Images        | `magick` (fallback `convert`), then `ffmpeg` | `imagemagick`, `ffmpeg` |
| Audio / video | `ffmpeg`                                     | `ffmpeg`                |
| PDF → image   | `pdftoppm`                                   | `poppler`               |
| A/V metadata  | `ffprobe` (optional, preview)                | `ffmpeg`                |

If a binary is missing, the tool shows a warning and a menu action to jump into **Packages** with the suggested package names.

---

## 15 usage scenarios

**1 — Screenshot to WebP for chat**  
Take a screenshot → it lands on the clipboard → open File Converter → `Ctrl+V` → see the shot on the right → select **WebP** → `Enter`. Result goes to `~/Downloads`. `Ctrl+C` copies the path; paste it into Slack/Discord, or use **Copy file** to put the file back on the clipboard.

**2 — Phone JPEG to PNG for a design tool**  
In the file manager, copy `IMG_2048.jpg` → `Ctrl+V` in the tool → pick **PNG**. Output sits beside the original in the same album folder.

**3 — Path from the terminal**  
In a terminal: `pwd` / tab-complete a path, copy `/home/you/work/banner.png`, paste with `Ctrl+V`. Same as a file-manager copy — preview and convert as usual.

**4 — `file://` URI from a browser download list**  
Some UIs put `file:///home/you/Downloads/shot.png` on the clipboard. That resolves the same way as an absolute path.

**5 — WAV voice memo → MP3**  
Copy a `.wav` recording → `Ctrl+V` → right panel shows a music icon + size (and duration if `ffprobe` is installed) → **MP3** → `Enter`. FFmpeg encodes with `libmp3lame`.

**6 — FLAC library rip → AAC / M4A for a phone**  
Copy a `.flac` → convert to **M4A** or **AAC**. Keep the lossless original; the lossy sibling lands next to it.

**7 — Meeting recording MKV → MP4 for sharing**  
Copy `meeting.mkv` → **MP4**. Uses H.264 + AAC with `+faststart` so the file streams sooner when uploaded later (still entirely local until _you_ upload).

**8 — Short clip → GIF for a bug report**  
Copy a short `.mp4` → **GIF**. FFmpeg builds an 8-second, ~10 fps, scaled GIF — enough for “look at this UI glitch” without a video host.

**9 — WebM screen recording → MKV remux**  
When you only need a different container, **MKV** uses stream copy (`-codec copy`) when FFmpeg can remux without re-encode.

**10 — PDF slide → PNG for a README**  
Copy `architecture.pdf` → preview shows page 1 (via `pdftoppm`) → **PNG** or **JPEG**. First page only in this MVP — perfect for a cover or diagram page.

**11 — Clipboard image → JPEG for email size limits**  
Paste a fat PNG screenshot → **JPEG** → Downloads. Smaller attachment without opening an editor.

**12 — ICO / AVIF round-trip for icons**  
Copy a master PNG → **ICO** for a favicon, or **AVIF** for a modern web asset. ImageMagick does the heavy lifting; FFmpeg is the fallback if Magick is absent.

**13 — Missing FFmpeg, recover via Packages**  
Paste a video with no `ffmpeg` installed → convert → warning names `ffmpeg` → menu **Install ffmpeg** opens Packages with that query. Install, paste again, convert.

**14 — Reveal and verify**  
After any successful convert, `Ctrl+O` opens the output folder in the file manager so you can drag the file into another app without hunting paths.

**15 — Convert, then convert the result again**  
PNG → WebP, then copy the new WebP from the file manager (or its path) → `Ctrl+V` again → JPEG. Each paste is a fresh input; the right panel always mirrors the current file.

**16 — Many PNGs → one PDF**  
In the file manager multi-select `page-1.png` … `page-5.png`, copy, `Ctrl+V`. The right panel shows a thumb strip; click a thumb to preview that page. Choose **PDF (combine)** → `Enter`. ImageMagick writes `images.pdf` beside the first file (one page per image). Paste more PNGs with another `Ctrl+V` to append pages before converting. `Ctrl+Backspace` clears the batch.

**17 — N→N: every PNG → WebP**  
Same multi-select paste, then pick **WebP × N**. Each source gets its own `.webp` next to it (`a.webp`, `b.webp`, …). Same pattern for audio (WAV × N → MP3) and video when the batch is all one family.

**18 — Mixed files → ZIP**  
Multi-select a PDF, a PNG, and a `.docx`, copy, `Ctrl+V`. The only (or top) target is **ZIP (3)**. `Enter` runs `zip -j` into `archive.zip` beside the first file. Works for any mix of files, not only images.

---

## Settings

No settings in MVP (`settings.json` is empty). Output rules are fixed: beside source, or Downloads for clipboard images.

---

## Permissions

| Permission  | Used for                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `clipboard` | `readFiles` / `readText` / `readImage` for input; `writeText` / `writeFiles` / `writeImage` for results |
| `fs`        | Stat/read source, write temp + cache previews, write converted output                                   |
| `shell`     | `which`, `xdg-user-dir`, spawn `magick` / `ffmpeg` / `pdftoppm` / `ffprobe`, `open` folder              |

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

---

## Platform & Environment

| Platform        | Supported | Notes                                                                  |
| --------------- | --------- | ---------------------------------------------------------------------- |
| Linux (X11)     | Yes       | File-manager paste via nautilus / GNOME clipboard + `text/uri-list`    |
| Linux (Wayland) | Yes       | Same; depends on the portal / file manager writing those formats       |
| macOS           | Partial   | Path + image paste work; file-manager `readFiles` uses `text/uri-list` |

Converters must be on `PATH`. Preview thumbs for images are served through `nuxy-ext://cache/com.nuxy.file-converter/…` (never `file://` in the renderer).

---

## Architecture notes

```
Ctrl+V → resolveClipboard
         ├─ readFiles()          (file manager)
         ├─ readText() → path    (absolute / ~/ / file://)
         └─ readImage() → temp   (screenshot)
              ↓
         buildPreview → cache URL / PDF thumb / ffprobe / text
              ↓
         Left: targetsFor(family)    Right: preview + properties
              ↓
         convert → magick | ffmpeg | pdftoppm → uniquePath → preview(result)
```

Worker isolation: no raw `fs` / `child_process` in the extension — only `core.*`.

---

## Out of scope (MVP)

- Drag-and-drop and native file picker
- Omnibar image attachment chips (`providerAccepts`)
- Multi-file batch convert
- Office / LibreOffice / pandoc document pipelines
- Uploading to any network service

---

## Development

```bash
pnpm -C src test -- ../extensions/file-converter/
```

Tests cover clipboard resolve order, format matrix, convert arg builders, preview cache URLs, backend IPC, and Ctrl+V controller actions.
