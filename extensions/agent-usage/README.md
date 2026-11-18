# Agent Usage

> Plan limits and today's token usage of the AI coding agents on this computer.

**Type:** `tool`  
**Version:** 1.0.0  
**ID:** `com.nuxy.agent-usage`  
**Permissions:** `fs` `network` `shell`

---

## Overview

Shows, for each AI coding agent found in your home folder, how much of its plan limit is used, when each window resets, and how many tokens it used since midnight. The left panel lists the agents; the right panel shows the selected agent's limit bars and today's tokens. The data reloads every minute while the tool is open.

## Agents and data sources

| Agent       | Plan limits                                                                                                                                                                                         | Today's tokens                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Claude Code | Live: 5-hour session, weekly, and model-scoped weekly limits from `api.anthropic.com/api/oauth/usage` (the endpoint behind `/usage`), with the Claude Code sign-in in `~/.claude/.credentials.json` | Assistant messages in `~/.claude/projects/**/*.jsonl` (incl. subagents), once per message id |
| Codex       | Snapshot: the last `rate_limits` Codex wrote to `~/.codex/sessions/yyyy/mm/dd/rollout-*.jsonl`. A window whose reset time has passed shows as empty                                                 | Last `total_token_usage` of each session started today                                       |
| OpenCode    | None (pay-per-use providers)                                                                                                                                                                        | `~/.local/share/opencode/opencode.db`, read with `sqlite3 -readonly`, including cost         |

Agents that are not installed are left out. Only transcript files changed today are read; files over 64 MB are skipped.

**Privacy:** the Claude token is only sent to `api.anthropic.com`, never logged, and never leaves the backend worker. Nothing else goes over the network. Codex limits come from local files, so no Codex credentials are read.

## Keyboard

| Key      | Action                            |
| -------- | --------------------------------- |
| ↑ / ↓    | Select an agent                   |
| Ctrl + R | Reload (skips the 1-minute cache) |

## Requirements

- `sqlite3` on `PATH` for OpenCode.
