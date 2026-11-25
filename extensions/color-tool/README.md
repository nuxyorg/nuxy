<!-- cspell:words AARRGGBB achromatopsia APCA ARGB favourite Favourite favourites gdbus gjs PyGObject hyprpicker Machado oklch OKLCH WCAG xcolor magick SWAYSOCK -->

# Color Tool

> Type or pick any color and get every format, an accessibility contrast check with a fix, palettes, color-blindness previews, the nearest Tailwind / CSS name, and the palette of any image you paste.

> **Status: phases 1–3 done (0.1.0).** See [Decisions](#decisions-010) for what was settled and what is unverified, and [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0
**ID:** `com.nuxy.color-tool`
**Permissions:** `shell` `storage` `fs`

---

## Overview

Designers and front-end developers handle the same color in Hex, RGB, HSL and now OKLCH, and keep asking the same questions: is text readable on it, what is its darker shade, what is it called in our Tailwind config, what color is that pixel on screen.

Color Tool answers all of them from one input, and goes further than the usual converter in four places:

- **Contrast that fixes itself.** When a pair fails WCAG, it suggests the nearest color, changing lightness only (in OKLCH, so hue and saturation stay), that passes AA or AAA. Copyable at once. It shows the newer **APCA** score too, which handles dark mode better.
- **Perceptual palettes.** Tints, shades and harmonies are built in OKLCH, so steps look evenly spaced (HSL palettes don't).
- **Inclusive design.** A preview of the color, or a palette, under the common color-vision deficiencies.
- **From an image.** Paste a screenshot or a photo into the omnibar, and Color Tool extracts its dominant palette.

---

## Extension Type

### `tool`

The query is the color (or two colors). A large swatch on the left, rows on the right.

### `provider`

- **A typed color** (`#ff8800`, `rgb(255 136 0)`, `oklch(…)`, `orange-500`, `0xFFFF8800`) shows one row: Hex as the title, RGB and OKLCH below. Enter copies the color in the `defaultFormat`; ⇧Enter opens the full view. A pair (`#222 on #fff`) answers with its ratio and verdict. Plain names (`tomato`), bare hex and bare numbers answer only inside the tool (see Decisions).
- **An image attachment** (`providerAccepts: ["image"]`) gives a "Palette of this image" row listing its 5 most dominant colors (hex) in the subtitle. Enter opens the tool with the full palette.

---

## Usage

### Activation

Select **Color Tool**, type a color anywhere, or paste an image and choose the palette row. With an empty query the tool shows recent and favourite colors.

### Input

| Notation                  | Examples                                                                |
| ------------------------- | ----------------------------------------------------------------------- |
| Hex                       | `#f80`, `#ff8800`, `#ff880080`, `ff8800`                                |
| RGB / RGBA                | `rgb(255, 136, 0)`, `rgb(255 136 0 / 50%)`, `255,136,0`                 |
| HSL / HWB                 | `hsl(32 100% 50%)`, `hwb(32 0% 0%)`                                     |
| OKLCH / OKLab / Lab / LCH | `oklch(0.75 0.18 55)`, `lab(70 40 75)`                                  |
| CSS named color           | `tomato`, `rebeccapurple`                                               |
| Tailwind                  | `orange-500`, `slate-900` (Tailwind v3 and v4 palettes)                 |
| Pair                      | `#222 on #ff8800`, `white on oklch(0.6 0.2 30)` → contrast between them |
| Integer                   | `0xFFFF8800` (Android ARGB), `16746496`                                 |

### Rows

- **Formats:**
  - Hex, RGB, HSL, HWB, OKLCH, OKLab, Lab, LCH.
  - Display P3 (`color(display-p3 …)`), marked when the color is outside sRGB.
  - Platform forms: Android `0xAARRGGBB`, Swift `UIColor(red:…)`, Flutter `Color(0xFF…)`.
  - Each row copies.
- **Names:** the nearest CSS named color and the nearest Tailwind shade, each with its ΔE (OKLab distance), so "≈ orange-500 (ΔE 1.2)" says how close it is.
- **Contrast:**
  - Against white, black, and the second color when given: the WCAG 2.2 ratio with AA / AAA for normal and large text, plus the APCA Lc value.
  - On a fail, a "Fix" row offers the nearest passing color (lightness search in OKLCH, hue and chroma kept). Copyable.
- **Palette:**
  - 11 shades from light to dark in OKLCH (like a Tailwind scale, 50–950). The input sits on the step closest in lightness.
  - Complementary, analogous, triadic, split-complementary.
  - Each row copies. `⇧ Enter` makes it the current color.
- **Vision preview:** the color and its palette as seen with protanopia, deuteranopia, tritanopia and achromatopsia (Machado 2009 matrices). Swatches only.
- **Theme tokens:** the active Nuxy theme's color tokens (`--color-accent` …) with their values, and which token is closest to the current color. Useful when building a theme extension.
- **CSS gradient:** `Ctrl` `⇧` `G` with two colors gives a `linear-gradient(in oklch, …)` string.
- **Export:** the shade scale as a CSS variables block (`--brand-50 … --brand-950`) and as a Tailwind config (v4 `@theme` block or v3 `theme.extend.colors`, following `tailwindVersion`).

### Picking from the screen

`Ctrl` `P` hides Nuxy, lets you click any pixel, and comes back with that color in the omnibar.

| Session                                           | Method                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| GNOME / KDE / any Wayland with xdg-desktop-portal | `org.freedesktop.portal.Screenshot.PickColor` over D-Bus through `gjs` (ships with GNOME) or `python3` + PyGObject |
| wlroots (Sway, Hyprland)                          | `hyprpicker` if installed, else `grim -g "$(slurp -p)" -t ppm -`                                                   |
| X11                                               | `xcolor` if installed, else the portal                                                                             |

### Palette from an image

The image (attachment) is decoded in the frontend, scaled to at most 128 px, and clustered in OKLab with k-means (k = 8, k-means++ seeding, a fixed seed so the result is stable). Clusters are ordered by population; near-duplicates (ΔE < 3) are merged. The result is the 5–8 dominant colors. Each opens in the tool.

### Keyboard Shortcuts

| Key               | Action                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `↑` `↓`           | Move through rows (hold to repeat)                                                               |
| `Enter`           | Copy the selected value                                                                          |
| `⇧` `Enter`       | Make the selected palette / fix color the current color                                          |
| `Ctrl` `P`        | Pick from the screen                                                                             |
| `Ctrl` `S`        | Add to / remove from favourites                                                                  |
| `Ctrl` `X`        | Swap foreground and background of a pair                                                         |
| `Ctrl` `⇧` `G`    | Copy the `linear-gradient(in oklch, …)` of a pair                                                |
| `Tab` / `⇧` `Tab` | Jump between sections: Formats → Names → Contrast → Shades → Harmonies → Export → Vision → Theme |

### Examples

**Example 1:** `#7c3aed` → copy `oklch(0.5413 0.2466 293.01)` for a design token. Its nearest Tailwind shade is `violet-600` (ΔE 0.0 in v3).

**Example 2:** `#9ca3af on #ffffff` → 2.53 : 1, fails AA. Fix row: `#707782` (4.51 : 1, passes AA; hue and chroma kept). Enter copies it. The AAA fix is `#535964` (7.04 : 1).

**Example 3:** Paste a brand screenshot → palette row with 6 swatches. Open one, take its 9-step scale for a theme.

**Example 4:** `Ctrl P`, click a button in another app → its color, formats and contrast against its label.

---

## Settings

| Key               | Type   | Default | Description                                                                       |
| ----------------- | ------ | ------- | --------------------------------------------------------------------------------- |
| `hexCase`         | select | `lower` | `lower` or `upper`                                                                |
| `defaultFormat`   | select | `hex`   | Format copied by the provider and the primary Enter: `hex`, `rgb`, `hsl`, `oklch` |
| `tailwindVersion` | select | `4`     | Palette for name lookup: `3` or `4`                                               |
| `picker`          | select | `auto`  | `auto`, `portal`, `hyprpicker`, `grim`, `xcolor`                                  |

---

## Permissions

| Permission | Used for                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `shell`    | The screen picker (`gjs` / `python3` for the portal, or `hyprpicker`, `grim` + `slurp`, `xcolor`), ImageMagick for non-PNG images |
| `storage`  | Recent and favourite colors                                                                                                       |
| `fs`       | Reading a pasted image (`core.fs.readFileBinary`, attachment cache paths only)                                                    |

---

## Privacy & Safety

- **Picking from the screen** goes through the desktop portal on Wayland. The compositor asks or shows its own picker, and only the single picked color is returned, never a screenshot.
- **Pasted images** are processed locally in memory and never stored by this extension. The attachment itself follows the kernel's attachment rules (cache, removed after 24 h).

---

## Performance

- **Conversions and contrast** are pure math, well under 1 ms. They run on every keystroke.
- **Image palette:** decoding plus k-means on ≤ 128×128 pixels takes ≈ 10–20 ms. It runs once per attachment.
- **The provider** answers from a cached parse, so it is instant.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

Color names (CSS, Tailwind) stay in English, since they are identifiers.

---

## Platform & Environment

| Platform                     | Supported | Notes                                           |
| ---------------------------- | --------- | ----------------------------------------------- |
| Linux (Wayland, GNOME / KDE) | Yes       | Picker via xdg-desktop-portal                   |
| Linux (Wayland, wlroots)     | Yes       | Picker via `hyprpicker` or `grim` + `slurp`     |
| Linux (X11)                  | Yes       | Picker via `xcolor` or the portal               |
| macOS                        | Later     | Picker needs a native helper (`NSColorSampler`) |

Everything except picking works on every platform.

---

## Cross-Extension Integration

- **Dev Toolkit:** hands hex colors over to this tool.
- **Theme extensions:** the Theme tokens section reads the active theme through `window.core.themes`, which makes this tool a companion for building themes (`theme-*` extensions).

---

## Architecture

```
color-tool/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-color-tool.ts  types.ts
  utils/
    parse.ts        CSS Color 4 parser (all notations, `none`, percentages, alpha) + Tailwind / int inputs
    convert.ts      sRGB ↔ linear ↔ XYZ ↔ OKLab / OKLCH, Lab / LCH (D50 / D65), HSL, HWB, Display P3, gamut mapping
    contrast.ts     WCAG 2.2 relative luminance + ratio; APCA (0.0.98G constants)
    fix.ts          nearest passing color by OKLCH lightness search
    palette.ts      OKLCH scales and harmonies
    cvd.ts          color-vision deficiency simulation (Machado 2009)
    names.ts        CSS named colors + Tailwind v3 / v4 palettes; nearest by ΔE OK
    extract.ts      image → palette (k-means in OKLab, deterministic)
    image.ts        PNG decoder, plain PPM parser (ImageMagick output)
    picker.ts       per-session picker plans, output parsers, the picker runner
    rows.ts         the tool's rows per section (pure)
    theme.ts        active theme tokens and the closest one
```

- **IPC (private):** `settings`; `pick` → `PickResult` (runs the picker plan); `colors` (recents and favourites), `addRecent`, `toggleFavourite`; `palette` (`{ path }` of an attachment). Public: `eval` (typed colors and image attachments) and `palette:open` (the palette row's Enter).

---

## Implementation Phases

| Phase | Scope                                                                                                  | Done when                                                            |
| ----- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| 1     | Parse all notations, all formats, WCAG contrast with fix, palettes, provider for typed colors, recents | Round trips between every pair of formats are stable within rounding |
| 2     | Portal / hyprpicker / xcolor picker, Tailwind and CSS names, APCA, favourites                          | `Ctrl P` works on GNOME Wayland without extra packages               |
| 3     | Image palette (attachment provider), vision preview, theme tokens, gradients, Display P3               | A screenshot of a known brand page yields its brand colors           |

---

## Test Plan

- **`parse`:** every notation in CSS Color 4 examples, invalid inputs, `none` components, alpha forms, Tailwind names (v3 vs v4), integer forms.
- **`convert`:** round trips; reference values from the CSS Color 4 spec sample code; gamut mapping of out-of-sRGB OKLCH colors.
- **`contrast`:** WCAG ratios against published reference pairs; APCA against the reference implementation's test values.
- **`fix`:** the result passes the target level and is the closest in lightness (property-based test over random colors).
- **`extract`:** a synthetic image with 3 known color blocks gives those 3 colors; the same image always gives the same order.
- **`picker`:** output parsing for the portal's `(ddd)` reply, `hyprpicker` hex, `grim` PPM pixel, `xcolor`.

---

## Decisions (0.1.0)

**Scope and settled questions**

- **Palette export: yes** (phase 3), as a CSS variables block (`--brand-50 … --brand-950`) and as a Tailwind config. The name is always `brand`; rename after pasting.
- **Multiple monitors:** only what this GNOME Wayland machine shows was checked (`PickColor` through the portal: picked colors come back through both `gjs` and `python3`). **Unverified:** KDE, and monitors with different scale factors on any compositor. The portal returns a color, not a position, so scaling should not matter, but nobody has tried it.
- **No `clipboard` permission:** copying uses `navigator.clipboard` in the frontend, like the sibling tools. `fs` is declared instead, for reading the attachment.

**Provider (omnibar)**

- Answers only notations nobody types by accident: `#hex`, CSS functions, `0xAARRGGBB`, Tailwind `name-NNN`, and pairs where one side is one of these. CSS names (`red`, `tan`, `tomato`), bare hex (`ff8800`, also a word like `decade`) and bare numbers stay inside the tool, following the roadmap rule that low-confidence guesses do not clutter the omnibar.
- Bare hex in the tool needs 6 or 8 digits and at least one letter: all-digit strings are integers (`16746496` = `#ff8800`).

**Formats and math**

- Internally a color is gamma-encoded sRGB floats that may lie outside 0…1, so OKLCH / Lab / P3 inputs outside sRGB survive untouched; sRGB formats (Hex, RGB, HSL, HWB, platform forms) are gamut mapped with the CSS Color 4 algorithm and marked "mapped into sRGB".
- Precision: OKLCH and OKLab 4 decimals (hue 2), Lab / LCH 2, HSL / HWB 2, Display P3 4. With that, format → parse → format is stable for every format, and A → B → hex returns the original hex for every pair of formats, except at most 1 trip in 1000 that lands one step (1/255) away on a rounding boundary (tested over 127 colors × 100 pairs).
- RGB → XYZ matrices are derived from the primaries and white points, and every inverse is computed, so round trips are exact to float precision.
- Contrast ratios are truncated, not rounded (`4.499` shows `4.49 : 1`), so a failing pair never reads as passing.
- **Fix:** steps OKLCH lightness by 0.001 outward in both directions (hue and chroma kept, then gamut mapped) and measures the copied hex, so the copy always passes. A color failing AA gets an AA fix; a color passing AA but not AAA gets an AAA fix. A single color is checked as text on white and on black; a pair only against its background.
- **APCA:** 0.0.98G-4g constants, matching the reference implementation's published values.
- **Shades:** fixed OKLCH lightness targets (the mean of the Tailwind v4 palettes) and a chroma curve relative to the input; chroma is reduced only as much as sRGB needs, keeping the hue exact.

**Picker**

- `auto`: wlroots (Hyprland, Sway, river, …) → hyprpicker, grim + slurp, portal; other Wayland → portal, hyprpicker, grim; X11 → xcolor, portal. A missing program falls through to the next; a cancel stops.
- Portal flow: the portal drops a request when the D-Bus connection that made it closes, so a one-shot `gdbus call` never gets an answer (and on GNOME 51 the portal backend can crash). One `gjs` process (or `python3` with PyGObject) subscribes to the predicted `Request.Response` path, calls `PickColor` with our `handle_token` and prints `RESPONSE <code> [r g b]`; it runs under `timeout` and gives up after 60 s.
- A pick outlives one `ext:invoke` (15 s): `pick` answers `pending` after 10 s and the frontend asks again with `{ poll: true }` until the color, a cancel or an error comes back.
- Nuxy hides during the pick and comes back through an internal deeplink (`nuxy://com.nuxy.color-tool/ff8800`, scheme `:color`): the renderer has no "show window" call. A deeplink path only fills the omnibar.

**Image palette**

- PNG (every pasted screenshot) is decoded in the backend with a small decoder (8-bit, non-interlaced) on `DecompressionStream`; other types (JPEG, WebP, …) go through ImageMagick (`magick`, then `convert`) under a 10 s limit, or show "required: magick (imagemagick)". This replaces the "decoded in the frontend" plan: one code path serves both the omnibar row and the tool, and it is testable.
- Sampling is nearest-neighbour (no blending of edges into fake colors), transparent pixels are skipped, identical colors are weighted, and the result can have fewer than 5 colors when the image has fewer.
- Palettes are cached in memory per attachment path (8 entries); nothing is written to disk.

**Deferred**

- Interlaced and 16-bit PNGs need ImageMagick-free decoding later (they currently show "Could not read this image").
- macOS picker (`NSColorSampler`).

---

## Manifest Reference

```json
{
  "id": "com.nuxy.color-tool",
  "name": "Color Tool",
  "version": "0.1.0",
  "type": "tool",
  "category": "developer",
  "icon": "contrast",
  "providerAccepts": ["image"],
  "permissions": ["shell", "storage", "fs"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval", "palette:open"],
    "samples": { "eval": { "text": "#ff8800" }, "palette:open": {} }
  },
  "deeplinks": { "schemes": [":color"] },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-color-tool",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
