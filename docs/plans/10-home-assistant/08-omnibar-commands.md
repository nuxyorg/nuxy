# 08 — Omnibar commands

## Goal

Control Home Assistant from the omnibar without opening the tool. Today the omnibar can find entities
(`utils/omnibar.ts`); extend it to understand short commands.

## Grammar (case- and diacritic-insensitive, en/tr/ja keywords from locales)

| Input                          | Result item                                                       |
| ------------------------------ | ----------------------------------------------------------------- |
| `salon ac`                     | entity match → Enter = primary action (today)                     |
| `salon ac 22` / `salon ac 22°` | "Set Salon AC to 22 °C"                                           |
| `salon ac off` / `kapat`       | "Turn off Salon AC"                                               |
| `salon ac cool` / `soğutma`    | "Set Salon AC to Cool"                                            |
| `masa lambası 40%`             | "Set Desk Lamp brightness to 40 %"                                |
| `priz on` / `aç`               | "Turn on Plug"                                                    |
| `kapı`                         | read-only: "Door · Closed · 2 h ago" (Enter opens the tool on it) |

- Parser is pure: `parseCommand(query, entities, locale) → Candidate[]`. Entity part fuzzy-matches name
  and id; the trailing token decides the action. Ambiguous → several items, best first.
- Items show the current state and the result (`22 °C → 24 °C`) so Enter is predictable.
- Enter runs the service call via backend; omnibar shows a success toast / error inline.
- Out-of-range values (AC min/max temp, 0–100 %) are clamped and the item says so.
- No action runs without Enter (no execute-on-type). Destructive domains (`lock` unlock, `cover` open)
  require the full keyword, never a partial match.
- `Tab` on a result opens the tool focused on that card.

## Tests

- `omnibar.test.ts`: table-driven parser cases for each row above in en/tr, ambiguity ordering,
  clamping, lock/cover safety rule, no match → no command items.
- Backend: Enter runs exactly one service call with the expected payload.

## Decisions

- Brightness and color temperature commands depend on spec 09 (light controls).
- Scenes and scripts appear as commands too: `film modu` → "Run scene Film mode".
- Media players: `salon tv pause`, `salon tv next`, `salon tv 30%` (volume).
- Covers: `perde 50%` sets position (09).
- Recent: the last 5 executed commands are listed first when the query is just `ha` or the HA keyword
  from locales.
- No deeplinks or other external triggers (see README).
