# Agent Usage

> Plan limits and today's token usage of the AI coding agents on this computer (Claude Code, Cursor, Codex, OpenCode).

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.agent-usage`  
**Permissions:** `fs` `network` `shell`

---

## Overview

Shows, for each AI coding agent found in your home folder, how much of its plan limit is used, when each window resets, a **7-day sparkline** of daily tokens, per-day and per-model breakdowns when available, and today's token split. The left panel lists the agents; the right panel shows the selected agent in detail. The data reloads every minute while the tool is open.

## Should I use Claude now?

The Claude Code page shows a verdict above the limit bars:

- **Peak hours** are weekdays 05:00–11:00 America/Los_Angeles (13:00–19:00 GMT). During peak, the 5-hour session limit drains faster; weekly limits are unaffected. Weekends are off-peak.
- **Good time**: off-peak, with a countdown to the next peak.
- **Usable, limits drain faster**: peak hours, with a countdown to the end of peak.
- **Better to wait**: peak hours with the session at 60% or more, or any session/weekly limit at 90% or more (with a countdown to its reset).

The peak window is a fixed rule in `utils/peak.ts`; update it if Anthropic changes it.

## Agents and data sources

| Agent       | Plan limits                                                                                                                                                                                           | History + today                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Claude Code | Live: 5-hour session, weekly, and model-scoped weekly limits from `api.anthropic.com/api/oauth/usage` (the endpoint behind `/usage`), with the Claude Code sign-in in `~/.claude/.credentials.json`   | Last 7 days from `~/.claude/projects/**/*.jsonl` (incl. subagents), once per message id      |
| Cursor      | Live: monthly / Auto / API % from `api2.cursor.sh` `DashboardService/GetCurrentPeriodUsage`, with the IDE sign-in in `~/.config/Cursor/User/globalStorage/state.vscdb` (Safe Storage unlock on Linux) | Last 7 days from `GetFilteredUsageEvents` (sparkline, per day, per model, cost)              |
| Codex       | Snapshot: the last `rate_limits` Codex wrote to `~/.codex/sessions/yyyy/mm/dd/rollout-*.jsonl`. A window whose reset time has passed shows as empty                                                   | Session folders for the last 7 local days                                                    |
| OpenCode    | None (pay-per-use providers)                                                                                                                                                                          | `opencode.db` grouped by local day for the last 7 days (`sqlite3 -readonly`), including cost |

Agents that are not installed are left out. Only transcript files touched in the last 7 days are read; files over 64 MB are skipped.

**Privacy:** the Claude token is only sent to `api.anthropic.com`; the Cursor token only to `api2.cursor.sh`. Neither is logged, and neither leaves the backend worker. Codex limits come from local files, so no Codex credentials are read. Cursor’s encrypted token is unlocked via `secret-tool lookup application cursor` (Chromium Safe Storage) and never written back to disk.

**Requirements (Cursor):** `sqlite3` and `secret-tool` (libsecret) on `PATH`.

## Keyboard

| Key      | Action                            |
| -------- | --------------------------------- |
| ↑ / ↓    | Select an agent                   |
| Ctrl + R | Reload (skips the 1-minute cache) |

## Requirements

- `sqlite3` on `PATH` for OpenCode and Cursor.
- `secret-tool` on `PATH` when Cursor stores an encrypted `cursor-safe-storage:v1:` session (typical on Linux).
