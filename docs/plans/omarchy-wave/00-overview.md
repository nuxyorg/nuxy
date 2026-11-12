# Omarchy wave 2 — overview

## Context

Power and the Package Manager are done. The user is now asking for the following, mostly inspired by the Omarchy menu:

- Quick toggles.
- A quick panel: Wi-Fi, Bluetooth, sound, power mode.
- CachyOS-compatible updates.
- Reminders.
- Pasting an image into the omnibar, with OCR, Lens, and Ask AI actions on it.
- World clocks, weather, and a calendar. Each one can be called inline the way the calculator is, and each one is also a full tool.
- Grouping on the overcrowded home page.

**The principle:** don't build an extension just to have one. Every extension is designed to the bar in [10-extension-quality-bar]:

- details panel
- multi-select
- Ctrl+K
- filter/sort tokens in the input
- inline results

## Decisions made (from the user)

- **Home page:** pinned items, then recent ones, then collapsed category rows. Typing switches to the flat search.
- **Calendar:** GNOME EDS (Evolution Data Server). It shares data with GNOME Calendar, and Google calendars added later through GOA come along automatically.
- **Updates:** `cachy-update` is a symlink to `arch-update` 4.4.6, the same tool that runs daily from the `arch-update.timer` user timer. We don't write our own updater; we call it.

## Facts found on the system

- Locations and capabilities:
  - GNOME Weather location is Istanbul: `gsettings org.gnome.Weather locations`, coordinates in radians.
  - GNOME Clocks world clocks contain Tokyo: `org.gnome.clocks world-clocks`.
  - `python3` with `gi` `GWeather 4.0` works: `find_nearest_city`, city name, time zone, and coordinates.
  - `gi` `ECal 2.0` works, giving EDS calendar access. The sources today are Personal (local) and Birthdays.
  - `ollama` `gemma4:e4b` capabilities include vision.
- Tool availability:
  - Tesseract is installed, but only `afr` and `osd` language data are present. `eng` and `tur` are missing.
  - Available: nmcli, bluetoothctl, wpctl/pactl, powerprofilesctl, gsettings, fwupdmgr, flatpak, wl-clipboard, gdbus.
- How the codebase works today:
  - The omnibar is a plain `<input>` with no paste handling. The eval payload is `{ text }` (`extensions/shell/controllers/provider-controller.ts:260`). `openTool(toolId, query: string)` (`extensions/shell/controller.ts:471`).
  - Home page:
    - `buildOmnibarSections` (`extensions/shell/utils/list-results.ts:99-160`) produces a single "Tools" section.
    - Recents are capped at 10 (`extensions/shell/backend.ts:23`).
    - There is no pin and no category concept.
    - Ctrl+K is empty when no tool is active (`controller.ts:410`).
  - Result cards:
    - Providers with `providerType: "result"` render as `nuxy-result-card` at the top (`frontend.ts:418`).
    - Enter copies the value (`controller.ts:512-536`).
    - The calculator is the example to follow.
  - There is no notification API. The `notifications` permission name exists (`packages/core/src/types.ts:23`). Worker timers keep running while the window is hidden.
  - `core.storage.read/write` (JSON) and `core.db.open` (SQLite) are available.
  - Clipboard: `readImage` returns a PNG data URL, and `writeImage`/`writeText` exist (`src/electron/spawn/host-handlers.ts:62-103`).

## Code to carry over from `~/Documents/notgoodextensions` (React era; only the pure logic is ported)

| Source                                                                                                                                           | What we take                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `remind/utils/parseReminder.ts`                                                                                                                  | `N[smhd] label`, `HH:MM[+d]`; uses an injected `now`; `formatRemaining`                                                                        |
| `time-calculator/backend.ts:12-261`                                                                                                              | `parseTime`, the offset calculation, `CITY_TO_TZ`. Fix the bug where `extractSourceTz` is always local, and fix DST for dates other than today |
| `calendar/calendar-utils.ts`, `utils/calendarGrid.ts` (merged), `calendar-key-conditions.ts`, `calendar-create-form.ts`, `utils/eventOptions.ts` | Month grid, day navigation, key conditions, form state machine (tests come along too)                                                          |

## Later candidates (not in this wave)

These are just noted down: ~~unit converter (`converter/units.ts`, which would feed the calculator inline)~~ (done 2026-11-13: `extensions/calculator/units.ts`), color (`utils/colorParse.ts`), docker (JSON-lines), ssh (`parseSshConfig`), bitwarden (`rbw`/`bw` detection plus the `screenState` machine), emoji (the Wayland paste problem is unsolved).

## Order of work

Each step is closed out with: TDD, the full suite, `pnpm check`, packaging, an Electron check, and a changelog entry.

0. Write the spec files (this plan, split).
1. **Shared infrastructure:**
   - `core.notifications`
   - `natural-time` parser
   - manifest `category`
   - home grouping and pinning
   - Ctrl+K on the home page
2. Update (`packages`). Small.
3. Quick settings.
4. Reminders.
5. World clock.
6. Weather.
7. Calendar.
8. Image attachments, then image-actions, then Ollama vision.

Each step is a separate deliverable. When one is finished I report and move on to the next.

## Verification (general)

- Each step: unit tests, `pnpm -C src test` (full suite), and `pnpm check`.
- Then repackaging into `~/.nxy/extensions`, and Electron checks with a temporary Playwright spec plus screenshots.
- Checks:
  - **Home:** groups, accordion, pinning from Ctrl+K, the glance row.
  - **Quick settings:** real state shows up. Toggling night light is confirmed with `gsettings get` and then reverted.
  - **Reminders:** a 5-second reminder produces a notification, and clicking it opens the tool.
  - **World clock:** the Tokyo card, a conversion, the meeting planner.
  - **Weather:** the Istanbul card, 7 days. Uses a single real network call; tests use fixtures.
  - **Calendar:**
    - Create a test event, check that it appears in GNOME Calendar, then delete it.
    - **Writing to EDS changes the user's real data, so before doing it I ask: "Should I create and then delete a test event?"**
  - **Image:** pasting a PNG produces the chip and the action section. OCR works after the language packages are installed (**that install requires sudo, so the user does it**). The Ollama tool receives the image.
- **Not run automatically:** update, Wi-Fi connect, anything that needs sudo, the Lens upload (it sends data to Google). Those are left for the user to test.
