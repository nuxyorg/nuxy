# 10-extension-quality-bar (applies to every extension)

The standard the Package Manager set, written down. **Every new extension spec has to answer each of these points, or justify why it doesn't.**

1. **Surfaces:** which of these does the extension use?
   - **Inline:** a result card or action item that comes up while you type in the omnibar.
   - **Tool:** the full screen.
   - **Ctrl+K**
   - **Home:** category and pinning.

   The inline answer covers the common case without opening the tool. The tool is for the deep case.

2. **The input is a query language.** Free text plus `@token`, `@key:value`, `@key:"a b"` and `@sort:x`. Parsing works the same way as `extensions/packages/utils/query.ts` (`parseQuery`/`applyToken`/`removeToken`); the plan is to **move it to core** (`packages/core/src/query-tokens.ts`). Every token is also reachable from a Ctrl+K submenu (with ✓ when active), using `controlOmniBar({type:'set'})`.
3. **Two panels:**
   - List on the left.
   - Details on the right, with information the list can't fit: properties-panel, tags, actions.
   - The right panel can also host a form or picker in place of the details. The source picker is the example.
4. **Multi-select wherever there is a list you can act on:**
   - Space toggles.
   - Ctrl+A selects all.
   - Esc clears.
   - The header shows "N · K selected".
   - Bulk actions apply to the checked rows.
5. **Keyboard model:**
   - ↑↓ moves into the list.
   - Typing goes back to the omnibar.
   - Enter is the primary action.
   - Hold Delete is destructive, **and runs on keyup** (`utils/key-release.ts` moves to core).
   - Destructive actions are a hold, never a single press.
   - Ctrl+R refreshes.
   - Alt+number or Tab is **not used**; no new key conventions are introduced.
   - The footer hint changes with the mode.
6. **States:**
   - loading: shimmer/skeleton
   - empty: an empty-state with suggestions ("type `@aur`…")
   - error: an alert, including a missing-dependency case that offers an "install with the Package Manager" action
   - stale data stays on screen during a refresh, and stale responses are dropped (generation counter)
7. **Dependency detection:** when a CLI or data file is missing, the extension doesn't crash. It shows an install suggestion as an action that opens the Package Manager with `{toolId:'com.nuxy.packages', query:'pkg1 pkg2'}`.
8. **Security:**
   - Arguments are passed positionally (`sh -c '…' -- "$@"`) and are never interpolated.
   - Secrets such as passwords never go in argv; they are passed through a 0600 temp file or stdin.
   - Destructive actions go only through a private channel.
9. **Live data:**
   - Data that changes over time (clock, countdown, Wi-Fi) refreshes on a tick only while the tool is open.
   - Inline cards are computed fresh on every eval.
10. **i18n:**
    - en/tr/ja.
    - Plurals use `{one, other}`.
    - Dates and times use `Intl` with the active language. **Turkish input is parsed too** (dk/sa/gün/yarın/pazartesi…).
11. **Tests:**
    - Parsers and pure logic are fully covered by unit tests.
    - The controller is tested with fake timers and fake IPC.
    - The frontend gets a light DOM render test.
    - The backend is tested with a mocked `core.shell.exec`.
    - Electron verification uses a temporary Playwright spec plus screenshots, and the spec is deleted afterwards.
12. **Settings:** only real preferences, with `settings.json` labels in i18n. Defaults must work with zero configuration.

## Shared modules to move to core (in step 1)

- **`packages/core/src/query-tokens.ts`:** the generic token parser, taken from `packages/utils/query.ts`. Its "set filters" become a parameter. The packages extension switches to using it.
- **`packages/core/src/key-release.ts`:** `waitForKeyRelease`.
- **`packages/core/src/natural-time.ts`:** a TR/EN natural-language date and duration parser, with `now` and `locale` injectable. Used by reminders, calendar and world clock.
  - Handles: `10dk`, `1s30dk`, `2h`, `1.5 saat`, `15:30`, `3pm`, `yarın`, `yarın 9'da`, `pazartesi 14:00`, `12 kasım`, `2026-11-12`, `in 2 hours`, `next friday`.
  - Returns `{ kind: 'duration'|'datetime', at: Date, allDay?, consumed: [start,end] }` plus the remaining label text.
  - Builds on `remind/utils/parseReminder.ts`.
