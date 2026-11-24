<!-- cspell:words alikes CLDR codepoint codepoints confusables favourites gemoji isaret işaret işareti kalp Kaomoji keycaps Licences localised Noto osascript sembol thumbsup uinput wtype ydotool ydotoold ZWSP Ꭺdmin -->

# Symbols & Emoji

> Find any emoji or symbol by name, in your language ("ok", "arrow", "euro", "kalp", "矢印"), and copy it with Enter. Paste any character to find out what it is, including invisible ones.

> **Status: 0.1.0.** Search, identify mode, category sidebar (all emoji per group), provider, skin tones, favourites and auto-paste work. Where the code differs from this design, see [0.1.0 differences](#010-differences-from-this-design).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0
**ID:** `com.nuxy.symbols`
**Permissions:** `clipboard` `storage` `shell`

---

## Overview

Typing ✓, →, €, —, ° or 👍 means hunting through a character map, a website, or a compose-key cheat sheet. The built-in emoji pickers (GNOME's `Ctrl .`, some apps') only know emoji and only English names.

Symbols & Emoji searches **every emoji and the useful parts of Unicode** (arrows, math, currency, typography, keyboard symbols, box drawing, Greek, superscripts) by name and keyword **in English, Turkish and Japanese**, using the official Unicode CLDR annotations. Typing `kalp` finds ❤️, `ok işareti` finds ✓, `矢印` finds →. Recently used characters come first, so the second time it is one keystroke.

It also works the other way round: **identify** any character. Paste "‌" (a zero-width non-joiner that broke a string comparison), "Ⅼ" (Roman numeral, not the letter L) or "–" (en dash, not a hyphen). It tells you exactly what each character is. This is a real debugging aid for odd text.

---

## Extension Type

### `tool`

A grid of results, with a details panel for the selected character.

### `provider`

`:smile`, `:check:` or `sym arrow` in the omnibar shows the top 5 matches inline as a row of characters. Enter copies the first; ⇧Enter opens the tool.

---

## Usage

### Activation

Select **Symbols**, type `emoji`, `symbol`, `sembol`, `絵文字`, or start a word with `:`.

### Search

- **Matching:** the CLDR short name and keywords in each of the user's preferred languages (from Settings → Language), plus GitHub / Slack shortcodes (`:thumbsup:`, `:tada:`) and common aliases (`tick` → ✓, `degree` → °).
- **Ranking:**
  1. exact name
  2. name prefix
  3. keyword match
  4. substring

  Within each tier, recently used characters rank first, then by Unicode's emoji ordering.

- **Typo tolerant** for words of 5+ letters (one edit). Turkish dotless/dotted i and diacritics are folded: `isaret` = `işaret`.
- **Category filters:** `@emoji`, `@smileys`, `@people`, `@nature`, `@food`, `@travel`, `@objects`, `@flags`, `@arrows`, `@math`, `@currency`, `@typography`, `@keyboard`, `@box`, `@greek`, `@super` (superscripts and subscripts), `@roman`.
- **By codepoint:** `U+2713`, `u2713`, `0x2713`, `&check;`, `✓`.

### Identify mode

When the query **is** one or more characters rather than a word, the tool switches to identify mode and lists each character:

- **Name and codepoint:** the Unicode name (`EN DASH`), codepoint (`U+2013`), general category, block and script.
- **Visibility:** whether it is invisible or confusable. "Looks like `-` (HYPHEN-MINUS U+002D)" comes from Unicode's confusables table.
- **Encodings:** UTF-8 and UTF-16 bytes, and the HTML entity, CSS and JS escapes.
- **Sequences** are broken down:
  - ZWJ emoji: 👨‍👩‍👧 = man + ZWJ + woman + ZWJ + girl.
  - Flags: 🇹🇷 = regional indicator T + R.
  - Skin tones and variation selectors.

This answers "why does this string not match?", the most common Unicode bug.

### Details panel

The character large, its name (in the UI language and English), codepoint(s), and each copyable form:

- the character itself
- `U+2713`
- HTML entity `&check;` / `&#x2713;`
- CSS `\2713`
- JS / JSON `✓` (surrogate pair or `\u{1F44D}` for astral characters)
- Python `\N{CHECK MARK}`
- UTF-8 bytes

### Keyboard Shortcuts

| Key             | Action                                                                                |
| --------------- | ------------------------------------------------------------------------------------- |
| `←` `→` `↑` `↓` | Move through the grid (hold to repeat)                                                |
| `Enter`         | Copy the character (and paste it, when [auto-paste](#auto-paste) is on and supported) |
| `⇧` `Enter`     | Copy the selected escape form from the details panel                                  |
| `Ctrl` `↑` `↓`  | Select the escape form `⇧` `Enter` copies                                             |
| `Ctrl` `C`      | Copy the codepoint (`U+…`)                                                            |
| `Tab`           | Choose a skin tone for emoji that have one (remembered)                               |
| `Ctrl` `F`      | Add to / remove from favourites (pinned above recents)                                |

### Auto-paste

Enter **always copies**. Pasting the character straight into the previously focused window additionally needs the desktop to allow synthetic input:

| Session                                 | Works with     | Notes                                                                                              |
| --------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| wlroots (Sway, Hyprland), KDE Wayland   | `wtype`        | Virtual keyboard protocol                                                                          |
| Any Wayland, with the `ydotoold` daemon | `ydotool`      | Needs `/dev/uinput` access                                                                         |
| X11                                     | `xdotool type` |                                                                                                    |
| **GNOME Wayland**                       | not supported  | GNOME offers no virtual keyboard protocol to clients. Copy only; Nuxy hides and you press `Ctrl V` |

Auto-paste is **off by default**. When it is on and the session cannot do it, the setting says so instead of silently failing.

### Examples

**Example 1:** `ok` → ✓ ✔ ☑ 👍 👌 🆗. Enter on ✓ copies it.

**Example 2:** `@arrows double` → ⇒ ⇐ ⇔ ⇑ ⇓ ⟹.

**Example 3:** `tire` (Turkish for dash) → — (em dash) – (en dash) ‐ (hyphen).

**Example 4:** Paste `Ꭺdmin` from a suspicious e-mail. Identify mode shows `Ꭺ` = CHEROKEE LETTER GO (U+13AA), which looks like the Latin `A`. A homoglyph.

**Example 5:** `:tada` → 🎉 inline in the omnibar, Enter. Copied without opening the tool.

---

## Settings

| Key               | Type   | Default      | Description                                                                  |
| ----------------- | ------ | ------------ | ---------------------------------------------------------------------------- |
| `skinTone`        | select | none         | Default skin tone: none, light, medium-light, medium, medium-dark, dark      |
| `emojiStyle`      | select | native       | System font, or Apple / Google / Twitter / Facebook art (CDN) for emoji only |
| `autoPaste`       | toggle | `false`      | Make Enter copy **and** paste (see the support table)                        |
| `recentCount`     | select | `32`         | How many recent characters to keep                                           |
| `searchLanguages` | select | UI languages | Extra languages whose keywords are searched                                  |

---

## Permissions

| Permission  | Used for                                                               |
| ----------- | ---------------------------------------------------------------------- |
| `clipboard` | Copying characters; reading the clipboard for "identify what I copied" |
| `storage`   | Recents, favourites, skin tone                                         |
| `shell`     | Auto-paste only (`wtype`, `ydotool`, `xdotool`), when enabled          |

---

## Privacy & Safety

- **Identify mode** reads text you type or paste into the omnibar. Nothing is stored except the characters you **chose** (recents).
- **Auto-paste** types only the single selected character into the window that had focus before Nuxy opened. It never types anything else.

---

## Performance

- **Data loading:** the data is split per language and loaded lazily. The base set (codepoints, CLDR English names, categories, ordering) is ≈ 250 kB of JSON, and each extra language adds ≈ 150 kB. The base set loads when the tool first opens (≈ 10 ms parse) and stays in memory while it is open.
- **Search:** a prefix trie plus a keyword inverted index, built once per load. Under 2 ms per keystroke for ≈ 5 000 entries.
- **The provider** (`:shortcode`) uses a small shortcode table in the backend (≈ 30 kB), so the omnibar never loads the full set.
- **The grid** renders only the visible rows.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

Search data is localised too. CLDR provides annotations (names and keywords) for emoji and many symbols in all three languages. Symbols CLDR does not annotate get curated keywords in `data/extra-<lang>.json`.

---

## Platform & Environment

| Platform              | Supported | Notes                                                 |
| --------------------- | --------- | ----------------------------------------------------- |
| Linux (X11 / Wayland) | Yes       | Copy everywhere; auto-paste per the table above       |
| macOS                 | Yes       | Auto-paste via `osascript` (Accessibility permission) |

How emoji look depends on the system emoji font (e.g. Noto Color Emoji). A missing glyph shows the tofu box, and the row says "no font for this character".

---

## Requirements

| Requirement                     | Notes                                          |
| ------------------------------- | ---------------------------------------------- |
| An emoji font                   | Noto Color Emoji or similar, for emoji display |
| `wtype` / `ydotool` / `xdotool` | Optional: auto-paste                           |

---

## Data Pipeline

A script (`scripts/build-data.mjs`, run by hand when Unicode updates, output committed) turns official sources into compact JSON:

| Source                                                   | Gives                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| Unicode `emoji-test.txt` (fully-qualified only)          | Emoji list, ordering, groups and subgroups, skin-tone variants |
| CLDR `annotations/{en,tr,ja}.xml` + `annotationsDerived` | Names and keywords per language                                |
| Unicode `UnicodeData.txt` + `Blocks.txt` + `Scripts.txt` | Names, categories, blocks and scripts, for identify mode       |
| Unicode `confusables.txt` (subset: Latin look-alikes)    | "Looks like" warnings                                          |
| GitHub gemoji `emoji.json`                               | Shortcodes                                                     |
| Curated list                                             | Symbol sets per category, aliases                              |

The script records the source versions in `data/VERSION` (e.g. "Unicode 16.0, CLDR 46"). Licences: Unicode data is under the Unicode License v3; gemoji is MIT. Both are noted in `data/LICENSES.md`.

For identify mode, the full `UnicodeData` names (≈ 1 MB) load only on first use.

---

## Architecture

```
symbols/
  backend.ts (provider: shortcodes)  controller.ts  frontend.ts  nuxy-tool-symbols.ts  types.ts
  data/       base.json  names-en.json  names-tr.json  names-ja.json  unicode-names.json  confusables.json
  scripts/    build-data.mjs
  utils/
    load.ts        lazy per-language loading
    index.ts       trie + inverted index, folding (case, diacritics, Turkish i)
    search.ts      query → ranked results (filters, codepoint queries, typo tolerance)
    identify.ts    string → segments (grapheme clusters via Intl.Segmenter) → per-codepoint info
    escape.ts      character → HTML / CSS / JS / Python / UTF-8 forms
    skin-tone.ts   applying / removing Fitzpatrick modifiers on ZWJ sequences
    paste.ts       session → paste plan (wtype / ydotool / xdotool / unsupported)
```

EXTENSION_GUIDE allows `data/` and `scripts/` (updated with this extension).

### 0.1.0: differences from this design

The layout above is the design. The code has:

- **Data as `.ts` modules.** The backend loader only transpiles `.ts`, so `data/base.ts`, `names-{en,tr,ja}.ts` and `unicode.ts` export JSON or line-based strings, parsed on first use. `data/curated.json` (category ranges, curated Turkish/Japanese keywords, the popular list) is only read by `scripts/build-data.mjs`. Rebuild with `node extensions/symbols/scripts/build-data.mjs` (downloads Unicode 18.0, Emoji 18.0, CLDR 49, gemoji and the WHATWG entities into a cache; `--offline` reuses it).
- **Sizes:** 3 996 entries (1 923 emoji, 332 with skin tones). Search data is about 730 kB (about 190 kB gzipped). The identify tables (`unicode.ts`: about 26 000 names, blocks, scripts, confusables, entities) are about 450 kB. The names table leaves out large historic scripts (Egyptian, Cuneiform, Tangut and similar); those characters show their block and code point.
- **Category sidebar** on an empty omnibar: favourites / recents (when non-empty), every emoji, then each Unicode group and the symbol groups. ↑↓ moves the category, → / Enter opens the grid, ← on the grid's left column returns to categories. Opening the tool lands on Smileys with the full group (not a 400-row cap); `@emoji` lists all ~1 900 emoji. Search still caps at 400 hits.
- **Details panel:** the large glyph, name and tags stay fixed at the top; escape forms scroll underneath. Ctrl+↑↓ moves the form and scrolls it into view.
- **No per-language lazy loading, trie or virtual grid yet.** Every language loads with the backend (about 90 ms the first time, 37 MB heap). Search is a linear scan over prepared, folded strings: 2–4 ms per query.
- **The provider uses the full data** in the backend (not a separate shortcode table). It answers `:shortcode`, `:shortcode:` (more confident) and `sym`/`emoji`/`sembol`/`記号`/`絵文字` + words.
- **Skin tone** is one setting cycled with Tab (no per-emoji picker, no mixed tones in multi-person emoji).
- **Auto-paste** waits 150 ms after Nuxy hides, then tries `wtype` or `xdotool` (types the character) and `ydotool` (presses Ctrl+V). Each runs under `timeout`. On GNOME Wayland only `ydotool` is tried, and the message says why.
- **Not done:** detecting characters the font cannot draw, and an e2e spec.

---

## Implementation Phases

| Phase | Scope                                                                                                            | Done when                                       |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1     | Data pipeline (emoji + CLDR en/tr/ja), search with ranking and folding, grid, copy, recents, provider shortcodes | `kalp`, `heart` and `ハート` all find ❤️ first  |
| 2     | Symbol categories and curated keywords, codepoint queries, details panel escapes, skin tones, favourites         | —                                               |
| 3     | Identify mode (names, confusables, sequence breakdown), auto-paste                                               | Pasting a ZWJ family emoji lists its components |

---

## Test Plan

- **`search`:** the ranking tiers; Turkish folding (`isaret` ↔ `işaret`, `I` / `ı`); Japanese queries; filters; codepoint forms; typo tolerance not matching short words.
- **`identify`:** grapheme segmentation for ZWJ sequences, flags, keycaps (`1️⃣`), variation selectors; invisible characters (ZWSP, ZWNJ, BOM, NBSP) named and marked; confusables.
- **`escape`:** astral characters (surrogate pairs in JS, `\u{…}`), Python `\N{…}` names, UTF-8 bytes.
- **`skin-tone`:** applying a tone to single and multi-person ZWJ sequences; emoji without tone support left unchanged.
- **`paste`:** plan per session (GNOME Wayland → unsupported, with the reason).
- **Pipeline:** a snapshot test of a small fixture subset of the sources → expected JSON.

---

## Open Questions

- **Kaomoji** (`(╯°□°)╯︵ ┻━┻`) as a category? Fun and popular, but needs a curated, localised list. Phase 3+.

---

## Manifest Reference

```json
{
  "id": "com.nuxy.symbols",
  "name": "Symbols & Emoji",
  "version": "0.1.0",
  "type": "tool",
  "category": "utilities",
  "icon": "smile",
  "permissions": ["clipboard", "storage", "shell"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval", "copy"],
    "samples": { "eval": { "text": ":tada" }, "copy": { "char": "✓" } }
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-symbols",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
