<!-- cspell:words AARRGGBB achromatopsia APCA ARGB favourite Favourite favourites gdbus hyprpicker Machado oklch OKLCH WCAG xcolor -->

# Color Tool

> Type or pick any color and get every format, an accessibility contrast check with a fix, palettes, color-blindness previews, the nearest Tailwind / CSS name, and the palette of any image you paste.

> **Status: planned.** Only this README exists. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0 (planned)
**ID:** `com.nuxy.color-tool`
**Permissions:** `shell` `storage` `clipboard`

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

- **A typed color** (`#ff8800`, `rgb(255 136 0)`, `oklch(…)`, `tomato`, `orange-500`) shows a swatch row with Hex and RGB. Enter copies the Hex. Choosing "Open in Color Tool" opens the full view.
- **An image attachment** (`providerAccepts: ["image"]`) gives a "Palette of this image" row with its 5 dominant colors as swatches.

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
  - 9 shades from light to dark in OKLCH (like a Tailwind scale, 50–900).
  - Complementary, analogous, triadic, split-complementary.
  - Each row copies. `⇧ Enter` makes it the current color.
- **Vision preview:** the color and its palette as seen with protanopia, deuteranopia, tritanopia and achromatopsia (Machado 2009 matrices). Swatches only.
- **Theme tokens:** the active Nuxy theme's color tokens (`--color-accent` …) with their values, and which token is closest to the current color. Useful when building a theme extension.
- **CSS gradient:** `Ctrl` `⇧` `G` with two colors gives a `linear-gradient(in oklch, …)` string.

### Picking from the screen

`Ctrl` `P` hides Nuxy, lets you click any pixel, and comes back with that color in the omnibar.

| Session                                           | Method                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GNOME / KDE / any Wayland with xdg-desktop-portal | `org.freedesktop.portal.Screenshot.PickColor` over D-Bus (`gdbus call …`); no extra program |
| wlroots (Sway, Hyprland)                          | `hyprpicker` if installed, else `grim -g "$(slurp -p)" -t ppm -`                            |
| X11                                               | `xcolor` if installed, else the portal                                                      |

### Palette from an image

The image (attachment) is decoded in the frontend, scaled to at most 128 px, and clustered in OKLab with k-means (k = 8, k-means++ seeding, a fixed seed so the result is stable). Clusters are ordered by population; near-duplicates (ΔE < 3) are merged. The result is the 5–8 dominant colors. Each opens in the tool.

### Keyboard Shortcuts

| Key         | Action                                                               |
| ----------- | -------------------------------------------------------------------- |
| `↑` `↓`     | Move through rows (hold to repeat)                                   |
| `Enter`     | Copy the selected value                                              |
| `⇧` `Enter` | Make the selected palette / fix color the current color              |
| `Ctrl` `P`  | Pick from the screen                                                 |
| `Ctrl` `S`  | Add to / remove from favourites                                      |
| `Ctrl` `X`  | Swap foreground and background of a pair                             |
| `Tab`       | Jump between sections: Formats → Contrast → Palette → Vision → Theme |

### Examples

**Example 1:** `#7c3aed` → copy `oklch(0.541 0.247 293)` for a design token. Its nearest Tailwind shade is `violet-600` (ΔE 0.0).

**Example 2:** `#9ca3af on #ffffff` → 2.5 : 1, fails AA. Fix row: `#6b7280` (4.8 : 1, passes AA). Enter copies it.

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

| Permission  | Used for                                                                                |
| ----------- | --------------------------------------------------------------------------------------- |
| `shell`     | The screen picker (`gdbus` for the portal, or `hyprpicker`, `grim` + `slurp`, `xcolor`) |
| `storage`   | Recent and favourite colors                                                             |
| `clipboard` | Copying results                                                                         |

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
    picker.ts       per-session picker plans and output parsers
```

- **IPC (private):** `pick` → `{ r, g, b } | null` (runs the picker plan); `recents`, `favourites`, `toggleFavourite`. Public: `eval` (typed colors and image attachments).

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

## Open Questions

- **Multiple monitors:** does the portal picker work across monitors with different scale factors on all compositors? Test on GNOME and KDE.
- **Palette export** as a Tailwind config snippet / CSS variables block (`--brand-50 … --brand-900`)? Cheap and useful; likely phase 3.

---

## Manifest Reference (planned)

```json
{
  "id": "com.nuxy.color-tool",
  "name": "Color Tool",
  "version": "0.1.0",
  "type": "tool",
  "category": "developer",
  "icon": "contrast",
  "providerAccepts": ["image"],
  "permissions": ["shell", "storage", "clipboard"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval"],
    "samples": { "eval": { "text": "#ff8800" } }
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-color-tool",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
