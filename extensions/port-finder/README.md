<!-- cspell:words EADDRINUSE EPERM etimes Htlnup kwin myorg pcpu pgid pids pkexec polkit ppid procps REUSEPORT Xorg Xwayland -->

# Port & Process Finder

> Type a port, see which process listens on it, and stop that process from the keyboard: the right way, whether it is a plain process, a systemd service or a Docker container.

> **Status: planned.** Only this README exists. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0 (planned)
**ID:** `com.nuxy.port-finder`
**Permissions:** `shell` `fs`

---

## Overview

`EADDRINUSE: address already in use :::3000` is one of the most common interruptions in development. The usual fix is a chain of commands (`lsof -i :3000`, read the PID, `kill`), and it often fails:

- **Docker:** the port belongs to `docker-proxy`, and killing that breaks the container.
- **systemd:** the port belongs to a service, and systemd starts it again a second later.
- **Dev servers:** the process is a child of `pnpm dev`, which keeps the terminal busy.

Port & Process Finder answers it in one step. Type `3000` and you see who holds the port (process, its parent chain, user, command line, working directory, uptime). Hold a key and it is stopped **in the way that sticks**: `kill` for a process, `systemctl stop` for a unit, `docker stop` for a container.

With an empty query it lists every listening port, which makes it a quick "what is running on my machine" view. It also answers the opposite question: `free 3000` gives the next free port.

---

## Extension Type

### `tool`

A list of listening sockets with the owning process, filtered by the query. A details panel for the selected socket.

### `provider`

In the omnibar, `:8080` or `port 8080` shows a one-line answer ("8080 → node · PID 41231 · 2 h") and choosing it opens the tool on that port. The provider answers in one `ss` call filtered by port, cached for 1 s, well under the 300 ms budget.

---

## Usage

### Activation

Select **Port Finder** in the tool list, or type `:<port>` anywhere. A deeplink also works: `nuxy://com.nuxy.port-finder/3000` (scheme `:port`). A path from an external deeplink only fills the query and never stops anything (see [Safety](#privacy--safety)).

### Query syntax

| Query               | Shows                                                                 |
| ------------------- | --------------------------------------------------------------------- |
| _(empty)_           | Every listening TCP socket, plus UDP when enabled, grouped by process |
| `3000`, `:3000`     | Sockets on port 3000                                                  |
| `3000-3010`         | A port range                                                          |
| `node`, `postgres`  | Sockets of processes whose name or command line contains the text     |
| `pid 4120`          | Sockets of one process                                                |
| `tcp`, `udp`        | One protocol, alone or combined (`udp 53`)                            |
| `free`, `free 3000` | The next free TCP port (from 3000, or from the given port)            |
| `established 443`   | Phase 2: outgoing connections to a port ("who is my app talking to?") |

### Each row

`3000 · node · next dev · PID 41231 · 2 h · 127.0.0.1`

- **Exposure tag:** `local` (127.0.0.1 / ::1) or `network` (0.0.0.0 / ::, reachable from other machines). A dev server reachable from a café's Wi-Fi is worth noticing.
- **Kind tag:** `process`, `service` (systemd unit), `container` (Docker / Podman) or `other user` (owned by another user, so the name is not visible).

### Details panel

- **Process:**
  - name, PID
  - command line: wrapped, secrets such as `--password=…` and `TOKEN=…` masked
  - working directory, user, start time and uptime
  - CPU % and memory (RSS)
- **Parent chain:** `systemd → gnome-terminal → zsh → pnpm → node`. Shows what started it, and which ancestor to stop to really end a dev server.
- **systemd unit:** read from `/proc/<pid>/cgroup` (e.g. `postgresql.service`, `app-gnome-code-1234.scope`). Units under `user@1000.service` are user services.
- **Container:** for `docker-proxy`, the container that publishes the port: name, image, status. Found with `docker ps --format '{{json .}}'` and matched by port.
- **Socket:** protocol, local address, the number of established connections on the port.

### Stopping, the right way

The hold action ("hold to confirm", the same component the shell already uses) picks the method from the kind:

| Kind                                                            | `Del` (hold)                                           | `⇧` `Del` (hold)          |
| --------------------------------------------------------------- | ------------------------------------------------------ | ------------------------- |
| Process                                                         | SIGTERM; if still alive after 3 s, offer SIGKILL       | SIGKILL                   |
| Process group (dev server under `pnpm`, `npm`, `cargo watch` …) | SIGTERM to the whole group (`kill -- -<pgid>`)         | SIGKILL to the group      |
| User systemd unit                                               | `systemctl --user stop <unit>`                         | —                         |
| System systemd unit                                             | `pkexec systemctl stop <unit>` (asks for the password) | —                         |
| Docker container                                                | `docker stop <container>`                              | `docker kill <container>` |
| Other user's process                                            | `pkexec kill <pid>` (asks for the password)            | `pkexec kill -9 <pid>`    |

After stopping, the list refreshes. If the port is still taken (a supervisor restarted it), the row says so and names the supervisor.

### Never stopped

PID 1, kernel threads, Nuxy itself, the display server and the session (`gnome-shell`, `kwin_wayland`, `Xorg`, `Xwayland`, `systemd --user`), and the parent shell of Nuxy's own launch. For these the action is disabled and the row says why.

### Keyboard Shortcuts

| Key              | Action                                                                  |
| ---------------- | ----------------------------------------------------------------------- |
| `↑` `↓`          | Move through the list (hold to repeat)                                  |
| `Del` (hold)     | Stop (method by kind, see above)                                        |
| `⇧` `Del` (hold) | Force-stop                                                              |
| `Enter`          | Open `http://localhost:<port>` (TCP); on a `free` result, copy the port |
| `Ctrl` `C`       | Copy the PID                                                            |
| `Ctrl` `⇧` `C`   | Copy the command line (masked)                                          |
| `Ctrl` `O`       | Open the working directory in the file manager                          |
| `Ctrl` `R`       | Refresh now                                                             |

### Examples

**Example 1:** `pnpm dev` fails with `EADDRINUSE :5173`. Type `:5173`: "5173 · node · vite · PID 9120 · 3 h · local". Hold `Del`. The whole `pnpm dev` group stops and the port is free.

**Example 2:** `:5432` → "postgres · service `postgresql.service`". Hold `Del` → `pkexec systemctl stop postgresql.service`.

**Example 3:** `:8080` → "docker-proxy · container `api-dev` (image `myorg/api:latest`)". Hold `Del` → `docker stop api-dev`.

**Example 4:** `free 3000` → "3002 is free (3000, 3001 in use)". Enter copies `3002`.

---

## Settings

| Key               | Type   | Default | Description                                                                     |
| ----------------- | ------ | ------- | ------------------------------------------------------------------------------- |
| `showUdp`         | toggle | `false` | Include UDP sockets in the empty-query list (mostly system noise: mDNS, DHCP …) |
| `refreshMs`       | select | `2000`  | Refresh while the tool is open: `1000`, `2000`, `5000`, `0` (manual)            |
| `groupByProcess`  | toggle | `true`  | One row per process with its ports, instead of one row per socket               |
| `stopGracePeriod` | select | `3000`  | How long to wait after SIGTERM before offering SIGKILL                          |

---

## Permissions

| Permission | Used for                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell`    | `ss` (sockets), `ps` (process details), `kill`, `systemctl`, `docker` / `podman`, `pkexec`                                                                             |
| `fs`       | `/proc/<pid>/cgroup`, `/proc/<pid>/cwd`, `/proc/<pid>/stat` (parent chain, unit, start time); `/proc/net/tcp*` for the owner of sockets whose process `ss` cannot name |

---

## Privacy & Safety

- **Nothing is stopped without a hold.** Deeplinks and provider results only fill the query.
- **Command lines are masked** before display and copy: `--password=…`, `--token …`, `*_KEY=…`, `*_SECRET=…`, URLs with `user:pass@`.
- **Privilege elevation** (`pkexec`) happens only for the item and the action you chose, and the prompt names the exact command.
- **Protected processes** (see [Never stopped](#never-stopped)) cannot be stopped from the tool at all.

---

## Performance

- **One refresh** is one `ss -Htlnup` (≈ 5 ms), one `ps -o … -p <pids>` for all owners, and a few `/proc` reads, cached per PID. `docker ps` runs only when a `docker-proxy` row exists.
- **Refreshing pauses** when the tool is hidden. Nothing runs while it is closed.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

---

## Platform & Environment

| Platform              | Supported | Notes                                                                             |
| --------------------- | --------- | --------------------------------------------------------------------------------- |
| Linux (X11 / Wayland) | Yes       | `ss` from iproute2                                                                |
| macOS                 | Later     | `lsof -nP -iTCP -sTCP:LISTEN` instead of `ss`; `launchctl` instead of `systemctl` |

`ss` names the process only when the current user may see it. For other users' sockets, the owner's UID comes from `/proc/net/tcp` / `tcp6` (the `uid` column, matched by inode), so the row can at least say "owned by root".

---

## Requirements

| Requirement         | Notes                                                         |
| ------------------- | ------------------------------------------------------------- |
| `iproute2` (`ss`)   | All mainstream distributions                                  |
| `procps` (`ps`)     | All mainstream distributions                                  |
| `polkit` (`pkexec`) | Optional: stopping other users' processes and system services |
| Docker / Podman     | Optional: container names and `docker stop`                   |

---

## Cross-Extension Integration

- **System Monitor:** shares `extensions/shared/process.ts` (signals, process groups, protected list, `pkexec` fallback). Ctrl+K → "Show in System Monitor".
- **Callable:** `core.extensions.invoke('com.nuxy.port-finder', 'whoListens', { port })` → `{ pid, name, kind } | null`. Lets other tools explain "port in use" errors, e.g. a future dev-server launcher.

---

## Architecture

```
port-finder/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-port-finder.ts  types.ts
  utils/
    parse-ss.ts        ss -H output → Socket[] (IPv4, IPv6 [::], *, several owners per socket)
    parse-ps.ts        ps -o pid,ppid,pgid,user,etimes,pcpu,rss,args → Process
    parse-cgroup.ts    /proc/<pid>/cgroup → systemd unit | container id
    parse-proc-net.ts  /proc/net/tcp* → { inode, uid, port } for nameless sockets
    query.ts           query → Filter (port, range, name, pid, proto, free)
    stop-plan.ts       (row, force) → StopPlan { command, args, elevated, description }
    mask.ts            command-line secret masking
    free-port.ts       ports in use → next free
```

- **Stop plan as data.** `stop-plan.ts` decides _what_ to run. The backend only executes the plan. This makes the dangerous part fully unit-testable without running anything.
- **IPC (private):** `list(filter)` → `Row[]`; `details(pid)` → `Details`; `stop({ pid | unit | container, force })` → `{ ok, stillListening, by? }`. Public: `eval` (provider), `whoListens`.

---

## Implementation Phases

| Phase | Scope                                                                                                 | Done when                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1     | List, port and name filters, details, SIGTERM / SIGKILL, process-group stop, protected list, provider | `:5173` from a running `pnpm dev` stops the whole group                         |
| 2     | systemd units, Docker / Podman containers, `pkexec`, other-user owners via `/proc/net`, `free`        | Stopping a user unit does not come back; `docker-proxy` rows show the container |
| 3     | `established` connections view; "wait until free" (watch a port and notify when it frees)             | —                                                                               |

---

## Test Plan

- **`parse-ss`:** fixtures with IPv4, IPv6, wildcard `*`, sockets without `users:(…)`, several processes on one socket (`SO_REUSEPORT`), names with spaces and quotes.
- **`query`:** every syntax form, plus invalid ports (0, 70000).
- **`stop-plan`:** each kind × force; the protected list (PID 1, own PID, `gnome-shell`); process-group detection (`pgid ≠ pid` and parent is a package manager).
- **`mask`:** passwords in flags, env-style secrets, URL credentials, and no false positives on ordinary paths.
- **`free-port`:** with ranges in use, wrap at 65535.
- **Backend:** with `core.shell.exec` mocked: EPERM → elevated plan offered, process already gone → refresh, still listening after stop → supervisor named.
- **Controller:** hold actions, `activeOn` disabled for protected rows, deeplink fills the query only.

---

## Open Questions

- **Stopping a group:** kill the process group, or walk up to the nearest package-manager ancestor (`pnpm`, `npm`, `yarn`, `bun`, `cargo`) and stop that? The ancestor is more predictable for dev servers. Decide with real cases.

---

## Manifest Reference (planned)

```json
{
  "id": "com.nuxy.port-finder",
  "name": "Port Finder",
  "version": "0.1.0",
  "type": "tool",
  "category": "developer",
  "icon": "link",
  "permissions": ["shell", "fs"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval", "whoListens"],
    "samples": { "eval": { "text": ":3000" }, "whoListens": { "port": 3000 } }
  },
  "deeplinks": { "schemes": [":port"] },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-port-finder",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
