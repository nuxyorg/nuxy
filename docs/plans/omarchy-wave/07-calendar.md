# 07-calendar (`com.nuxy.calendar`, category productivity)

## Data: EDS

- **Helper:** `helpers/eds.py`, run with `python3 -I`, using `gi` `ECal 2.0` and `EDataServer 1.2`. JSON in and out:
  - `sources`
  - `list --from ISO --to ISO [--source uid]`, with recurrences expanded via `e_cal_client_generate_instances`
  - `create {source, summary, start, end, allDay, location, description, alarmMin}`
  - `update`
  - `delete uid [--recurrence-id]`
- One process per call. Reads are cached per month while the tool is open.
- **Fallback:** if EDS or gi is missing, show an error plus a "Install with the Package Manager: evolution-data-server python-gobject" action. **There is no local SQLite.**
- Alarms (VALARM) use EDS's own reminder daemon (`evolution-alarm-notify` / gnome-shell), so we don't duplicate them. The reminder field in the form just writes a VALARM.

## Surfaces

- **Inline:**
  - `takvim` / `bugün` / `today` / `agenda` → a card listing today's events ("15:00 Meeting · 17:30 Gym"). Enter opens the tool.
  - `yarın 14:00 dişçi` / `cuma 10:00 toplantı 1s` / `12 kasım doğum günü` (all-day) → "Add to calendar: Dentist — Tomorrow 14:00–15:00". Enter opens the right-panel form **pre-filled**; a second Enter saves.
    - Uses natural-time.
    - Duration: `1s`/`90dk`, default 1 hour.
- **Glance:** "Next: 15:00 Meeting".
- **Tool, with two views (switched from Ctrl+K "View" or by token):**
  - **Agenda view (default):**
    - **Left:** events from today onward, grouped by day under section headers ("Today", "Tomorrow", "Fri 14 Nov"). Each row shows a time range, the calendar colour as a dot, and the title.
    - **Right:** details — title, time, location (a "Open in map" link), description, calendar, attendees, repeat rule — plus the edit form.
  - **Month view:**
    - **Left:** the month grid (ported `buildCalendarGrid`), with an event dot on each day. Arrows move between days and PgUp/PgDn between months.
    - **Right:** the selected day's events.
- **Query language:**
  - Free text searches title, location and description.
  - `@today @week @month`, `@calendar:"Personal"`, `@view:agenda|month`.
  - A date expression (`12 kasım`, `next week`) jumps to that date.
- **Multi-select:** in agenda view, Space/Ctrl+A. Bulk actions are delete (hold Delete) and "Move to calendar…" from Ctrl+K.
- **Keys:**
  - Enter opens the details or form.
  - N is not added; "New event" is in Ctrl+K, and you can also type it directly in the omnibar.
  - Hold Delete deletes, on keyup. A recurring event asks "only this one / all of them" in the right panel.
  - Ctrl+R refreshes.
- **Form (ported `calendar-create-form`):**
  - Fields: title, start, end/duration (natural-time input with a live preview), all day, calendar (select), location, reminder (none/5/15/30/60), description.
  - Tab and Shift+Tab move between fields. **Tab is used only inside the form.**
  - Ctrl+Enter saves.

## Tests

- Helper JSON contract: test the Python script's argument parsing and JSON output with a fake `gi` module, or keep it small and test only the TS side.
- TS: event normalization, all-day and time zone handling, recurrence instances, day grouping, query parsing.
- Form state machine (port the existing tests).
- Month grid (port).
- Controller: view switching, pre-filled form, delete confirmation for recurring events.
