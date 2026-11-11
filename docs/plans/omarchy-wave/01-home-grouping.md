# 01-home-grouping

## Problem

More than 20 tools sit under a single "Tools" header (`list-results.ts:113`).

## Design

- **Manifest:** a new `category` field in `ExtensionManifest`, documented in `rules/EXTENSION_GUIDE.md`.
  - Allowed values: `system | productivity | media | ai | developer | search | utilities`.
  - Without a category, the tool goes under `utilities`.
  - Existing manifests:
    - system: power, packages, quick-settings, settings, store
    - productivity: notes, clipboard, reminders, calendar, world-clock, weather
    - media: video-downloader, download-manager, qbittorrent, nyaa, stremio, file-transfer
    - ai: ollama
    - developer: ipc-explorer, icon-browser
    - search: angrysearch
- **Home with an empty query:**
  1. **★ Pinned:** in the user's chosen order.
  2. **Recent:** the 5 most recent, skipping pinned ones.
  3. **Categories:** one row per category.
     - Title: the category name. Subtitle: the first 3 tool names plus "+N". Leading icon: the category icon. Trailing: a count tag.
     - Enter or → expands it as an accordion: the category's tools appear indented under the row. ← or Enter on the row collapses it.
     - Expansion state is kept in memory until the window closes.
- **Typing:** behaves as today. All tools go into one flat list ranked by affinity, and the categories are ignored. Recent and pinned items get a small score boost.
- **Ctrl+K on the home page** (new; today the palette is empty when no tool is active). The shell supplies the actions for the selected tool row:
  - Pin / Unpin
  - Move up / Move down (only in the Pinned section)
  - Open settings (if the tool has settings)
  - Hide from home
    - The tool still turns up when typed, but doesn't appear on the home page.
    - A "Show hidden tools" toggle goes in the shell settings.
- **Storage:** `pinned: string[]` and `hidden: string[]` live in shell backend storage, next to recents (`extensions/shell/backend.ts`).
- **Optional "glance" row** (shell setting `homeGlance`, default on):
  - A single compact line at the top of the home page: `14:32 · İstanbul 18° ☁ · Next: 15:00 Meeting · 2 reminders`.
  - **Mechanism:** a new provider capability, `glance` (manifest `providerGlance: true`). With an empty query the shell sends providers that have this capability `eval({text:'', glance:true})`. Each returns at most one short segment, and the segments are joined.
  - Enter on a segment opens that tool.
  - Providers: world clock, weather, calendar, reminders.
  - This sets the inline surface of [10] for the empty-query case.

## Files

- `packages/core/src/types.ts` (`category`, `providerGlance`)
- `extensions/shell/utils/list-results.ts` (`buildHomeSections`)
- `extensions/shell/controller.ts` (home palette actions, expand/collapse keys)
- `extensions/shell/backend.ts` (pinned/hidden)
- `extensions/shell/frontend.ts` (accordion render, glance row)
- the shell locales
- all manifests (`category`)
- `rules/EXTENSION_GUIDE.md`

## Tests

- `buildHomeSections`: pinned/recent/category ordering, hidden filtering, accordion items, the flat list while typing.
- Palette actions: pin, unpin, move.
- Glance merge and timeout. A slow provider is skipped after 300 ms.
