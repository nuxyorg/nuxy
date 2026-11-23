<!-- cspell:words EADDRINUSE iface plasmashell EPERM etimes Htlnup kwin myorg pcpu pgid pids pkexec polkit ppid procps REUSEPORT Xorg Xwayland -->

# Port & Process Finder

> Type a port, see which process listens on it, and stop that process from the keyboard: the right way, whether it is a plain process, a systemd service or a Docker container.

> **Status: phases 1 and 2 done** (2026-11-24). Phase 3 is open. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0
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

| Permission | Used for                                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell`    | `ss` (sockets), `ps` (process details), `kill`, `systemctl`, `docker` / `podman`, `pkexec`                                                                                                                 |
| `fs`       | `/proc/<pid>/cmdline` (command line, package-manager detection), `/proc/<pid>/stat` (has it exited), `/proc/<pid>/cgroup` (unit, only when `ss` printed none), `/etc/passwd` (user names), `pkexec` lookup |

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

`ss` names the process only when the current user may see it. For other users' sockets, `ss -e` still prints the owner's UID (left out when it is 0, i.e. root), the inode and the cgroup, so the row can say "owned by root" and name the unit (`coolercontrold.service`) or the container (`docker.service` sockets matched to `docker ps` by port). This made the planned `/proc/net/tcp` reader unnecessary.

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
    parse-ss.ts        ss -Htulnpe → Socket[] (IPv4, IPv6 [::], *, %iface, several owners, uid/inode/cgroup)
    parse-ps.ts        ps -e -o pid,ppid,pgid,sid,uid,etimes,pcpu,rss,comm → PsRow; /proc cmdline; /etc/passwd
    parse-cgroup.ts    cgroup path → systemd unit (user or system) | container id | scope
    containers.ts      docker ps / podman ps → containers and their published host ports
    rows.ts            sockets + processes + containers → Row[] (grouping, kind, stop plans), filters
    query.ts           query → Filter (port, range, name, pid, proto, free); provider `:port`
    free-port.ts       ports in use → next free
    deeplink.ts        deeplink path → `:<port>` query
    format.ts          uptime and memory
../shared/process.ts   stop plan, protected processes, process-group choice, command-line masking
```

- **Stop plan as data.** `extensions/shared/process.ts` (`planStop`) decides _what_ to run. The backend only executes the plan. The dangerous part is fully unit-testable without running anything. System Monitor reuses the module.
- **Every command runs under `timeout`** (`timeout -k 2 <s> …`): 5 s for `ss`, `ps`, `kill`, `docker ps`; 40 s for `docker stop`; 60 s for `systemctl`; 120 s for anything through `pkexec` (it waits for the password). Exit 127 from `timeout` means the program is missing: the tool shows "Required: X (package)" and never throws.
- **One refresh** is one `ss -Htulnpe`, one `ps -e` (the whole table: the parent chain and the process group need it), `/proc/<pid>/cmdline` of socket owners and their ancestors, and `docker ps` / `podman ps` only when a docker / podman socket exists.
- **IPC (private):** `list({ query })` → `{ filter, rows, free, missing, refreshMs }`; `details({ pid, ports })` → `{ cwd, connections }`; `stop({ key, force, elevate })` → `{ outcome, display, by?, reason?, missing? }`; `openPort({ port })`; `openDir({ pid })`. `stop` rebuilds the row and its plan from a fresh snapshot: the frontend only names the row. **Public:** `eval` (provider), `open` (provider items: returns `{ toolId, query }`, never stops anything), `whoListens`.

### Decisions

- **Stopping a group** (was an open question): walk up from the process to the nearest package-manager ancestor (`pnpm`, `npm`, `yarn`, `bun`, `cargo`, `deno`, `uv`, also `node …/pnpm.cjs` and `npm run …`) **within the same process group**, and when it leads that group, signal the whole group. Otherwise signal the process's own group when it is a group leader, else only the process. A group is never signalled when any member is protected: on GNOME, `pnpm` started from the app grid shares gnome-shell's group, and then only the process is stopped.
- **Kinds, in order:** a container (its port is published by `docker ps` / `podman ps`, the socket belongs to `docker-proxy` / `rootlessport` or to `docker.service`), a service (the cgroup names a `.service`; scopes such as `app-gnome-*.scope` are not services), another user's process (`pkexec kill`, never the group), else a process.
- **Protected:** PID 1, kernel threads, Nuxy, its ancestors (the launch shell) and its Chromium helpers, the session and display (`gnome-shell`, `kwin_*`, `Xorg`, `Xwayland`, `plasmashell`, `Hyprland`, `sway`, `gdm`, `sddm`, `dbus-*`, `systemd --user`, …). Units that would end the session (`user@*.service`, `org.gnome.Shell@*.service`, `gdm.service`, `dbus*.service`, …) are protected too, and `docker.service` / `containerd.service` are never stopped to free one port: a docker socket without a known container is not stoppable.
- **Units have no force:** `⇧ Del` is disabled for them (systemd decides). After EPERM the row says so, and the next hold retries through `pkexec`.
- **"Still running" / "taken again":** after a signal the tool waits up to `stopGracePeriod` for the process to exit; if it is still alive, the row offers `⇧ Del`. Then it re-reads the sockets; if the port is held again, the row names the supervisor (the unit, the container, or the new owner's parent).
- **Deeplink:** `nuxy://com.nuxy.port-finder/3000` fills the omnibar with `:3000`; anything but a port is ignored.
- **The provider** answers only `:8080` and `port 8080` (a bare number is the calculator's), from a socket list cached for 1 s.

---

## Implementation Phases

| Phase | Scope                                                                                                 | Done when                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1     | List, port and name filters, details, SIGTERM / SIGKILL, process-group stop, protected list, provider | `:5173` from a running `pnpm dev` stops the whole group                         |
| 2     | systemd units, Docker / Podman containers, `pkexec`, other-user owners via `ss -e`, `free`            | Stopping a user unit does not come back; `docker-proxy` rows show the container |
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

- **Stopping a group:** decided, see [Decisions](#decisions).
- **A process inside a protected unit** (e.g. a `node` helper that a GNOME Shell extension runs inside `org.gnome.Shell@user.service`) is not stoppable today, although signalling the process alone would be safe. Allow a process-only stop there?

---

## Manifest Reference

See [`manifest.json`](manifest.json). Public channels: `eval`, `open`, `whoListens`; deeplink scheme `:port`.
