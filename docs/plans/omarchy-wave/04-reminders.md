# 04-reminders (`com.nuxy.reminders`, category productivity, permissions storage + notifications)

## Core: notification API (step 1)

- `core.notifications.show({ title, body?, urgency?: 'low'|'normal'|'critical', actions?: [{id,label}], tag? })` returns a `Promise<{ clicked?: true, action?: id }>`.
- Implemented in the main process with Electron `Notification`. Wired through `host-channels.ts` and `core-proxy.ts`, gated by permission.
- Clicking the notification **brings Nuxy forward and opens the reminders tool**. A new host event, `notification:click`, calls `openTool` with the extension id.

## Surfaces

- **Inline:** `10dk çay`, `hatırlat 15:30 toplantı`, `yarın 9'da faturayı öde`, `in 2h stretch`.
  - Uses natural-time.
  - The item reads "⏰ çay — 14:52 (in 10 min)". Enter saves and hides the window.
  - A bare number does not trigger it; there has to be a unit, a time, a keyword or a day word.
  - When the same text is also a valid calendar event, both items appear: the reminder first, then "Add to calendar".
- **Glance:** "2 reminders · next 14:52".
- **Tool:** list and details.
- **Ctrl+K:** Show (active / done / all), "Clear completed", "Snooze 5/10/30 min" for the selected rows.

## Tool

- **Left:** active reminders, sorted by time remaining.
  - Title, then the remaining time (live, 1 s tick), and the "missed" tag.
  - Done reminders appear under `@done`.
- **Right:** text, exact time (`Intl`, full), creation time, repeat (if set), and the edit form.
  - The form has text and time fields. Time is natural-time input with a live preview ("→ Tomorrow 09:00").
- **Query language:** `@active @done @missed @today`, `@sort:due|created`.
- **Keys:**
  - Enter edits.
  - Space/Ctrl+A select.
  - S snoozes the checked rows. **There is no new single-letter key convention, so this goes in Ctrl+K and Enter on the right panel instead.**
  - Hold Delete deletes, on keyup.
- **Repeating reminders (`her gün 9:00 su iç`, `every monday 10:00`):**
  - Rule: `{ every: 'day'|'week'|'weekday', at }`.
  - After firing, the next occurrence is scheduled.
  - **Optional but cheap**, so it's included in this wave.

## Backend

- `reminders.json` holds `{id, text, dueAt, createdAt, repeat?, firedAt?, snoozedFrom?}`.
- Each reminder gets its own `setTimeout`. Timeouts above 2³¹ ms are armed in chunks.
- At startup everything is re-armed. Reminders that came due while the app was closed fire with a "missed" note.
- On firing: notification, then a `firedAt` mark (the reminder moves to done), and the next occurrence is scheduled for repeats.
- The notification's "Snooze 10 min" action reschedules it.

## Tests

- natural-time integration.
- Fake timers: firing, re-arming, missed, chunked arming, repeat.
- IPC: create/update/delete/snooze.
- Controller: countdown tick, filters.
