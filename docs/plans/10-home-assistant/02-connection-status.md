# 02 — Connection status

## Goal

When Home Assistant is unreachable the user should see it on the card itself, not only in a banner,
and should not be able to press switches that will silently fail.

## Behavior

- Connection state: `connected` | `connecting` | `disconnected` | `polling` (REST fallback, see 01).
- **Disconnected**: on every tile/card that has a switch (header power on the AC, toggle on plugs/lights),
  the switch is replaced by a small chip: `⌁ Disconnected` (icon + short label; icon only on 1×1 cards).
  States keep showing the last known values, dimmed (`opacity` token, not grey-out of text color).
- Toggle keys (`Enter`, `O`, `F`, `+/-`) on a disconnected card do nothing and show a toast
  "Home Assistant is offline" once per 5 s (no toast spam).
- **Connecting** (reconnect in progress): chip reads `Reconnecting…` with the existing busy spinner.
- When connection returns, chips crossfade back to switches (`--motion-duration-moderate`).
- A disconnect shorter than 1.5 s shows nothing (avoid flicker on WS reconnects).
- The existing connection-error alert (`utils/connection-error.ts`) stays for the "never connected /
  bad token / bad URL" case; the chip is for "was connected, lost it".
- The `!` problem indicator (03) is not used for disconnected — the chip already is the signal.

## Tests

- `connection-status.test.ts`: state machine transitions, 1.5 s grace, toast throttle.
- Controller test: toggle actions are no-ops while disconnected.

## Decisions

- Read-only sensor tiles while disconnected: dimmed values plus a small `⌁` glyph in the tile corner
  (the same place a switch would be), so every tile shows the state consistently. Focusing the tile
  shows "Last update 3 min ago" as a tooltip line; the detail panel (05) shows it permanently.
- The AC card: header power switch becomes the chip; all inner controls (gauge, fan, modes, popovers)
  are disabled (`aria-disabled`, no busy spinners) and show the dimmed last state.
- A global indicator also appears in the tool's status bar (`⌁ Offline · retrying in 8 s`, `R` retries
  now), so the reason is visible even with no switch on screen.
- `polling` (REST fallback) shows a subtle status-bar note "Live updates unavailable (polling)", no chip.
