<!-- cspell:words amdgpu baloo coretemp cpufreq diskstats hwmon kworker loadavg noheader nounits powermetrics sistem sparkline sparklines sysfs yavaş DIMM spd5118 vte ghostty -->

# System Monitor

> Tells you what is slowing the machine down right now: CPU, memory, disk or heat, and which app is responsible. Then it lets you stop that app from the keyboard.

> **Status: phases 1–3 done (0.1.0).** See [Decisions](#decisions) for what differs from the first draft, and [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ home glance)
**Version:** 0.1.0
**ID:** `com.nuxy.system-monitor`
**Permissions:** `fs` `shell`

---

## Overview

When a computer feels slow, a classic monitor (top, GNOME System Monitor) shows forty numbers and leaves the conclusion to you. CPU can read 15 % while the machine crawls, because the real bottleneck is a disk queue or memory swapping.

System Monitor starts from the question instead: **what is the bottleneck?** The Linux kernel answers it directly with **pressure stall information (PSI)** in `/proc/pressure/{cpu,memory,io}`: the share of time tasks were stalled waiting for a resource. A high IO pressure means "things wait for the disk", whatever the CPU meter says. The tool turns PSI into a one-line verdict ("Disk is the bottleneck: tasks waited 84 % of the last 10 s. Biggest reader: `qbittorrent`") and puts the responsible app at the top of the list.

Under the verdict are live meters (CPU per core, memory and swap, disk and network rates, temperatures, GPU, battery). The process list is grouped **by app**: Chrome's thirty processes become one row with their sum, expandable to the individual processes. Stopping an app uses the shared, safe stop logic from Port Finder.

It reads the kernel's own counters (`/proc`, `/sys`), so it needs no extra program, and it samples **only while open**.

---

## Extension Type

### `tool`

Two views, switched with `Ctrl` `D` (the `detailedView` setting picks the one it opens in):

- **Minimal** (default): a full-width process table (name, CPU, memory, disk).
- **Detailed**: the meters on the left; on the right the table with a PID column too, and the selected row's command line, user, unit and stop commands below it.

In both, the verdict is one line under the table. The table reads like a task manager's Processes tab, in three sections that never mix: **Apps** (desktop app scopes), **Background** (your user services, terminal processes, containers) and **System** (the kernel, system services, the login session, the user manager's `session.slice` such as GNOME Shell and PipeWire, the GNOME session manager, and any group with another user's process). Within a section rows follow the sort, so a row never jumps between sections. Otherwise: one column per value, the system totals (CPU %, memory used %, disk throughput) in the header, the sorted column marked.

### Home glance

With an empty omnibar, the home page can show one short line:

- `Load 2.56 · RAM 12.7/62.0 GB` normally.
- `Disk busy · IO 78 %` when a pressure is a bottleneck (`CPU busy`, `Memory tight` likewise).

The glance reads `/proc/loadavg`, `/proc/meminfo` and `/proc/pressure/*` in one `core.fs.readMany` (no sampling, no process scan, no shell; 0.6 ms on the development machine). It therefore shows the load average instead of a CPU %, and names no app (see [Decisions](#decisions)). Clicking it opens the tool.

---

## Usage

### Activation

Select **System Monitor**, type `top`, `cpu`, `ram`, `memory`, `slow`, `yavaş`, `sistem`, or click the glance.

### The verdict

PSI `some avg10` (share of the last 10 s at least one task was stalled) per resource, with these thresholds:

| Resource | Calm   | Busy    | Bottleneck                  |
| -------- | ------ | ------- | --------------------------- |
| CPU      | < 10 % | 10–40 % | > 40 %                      |
| Memory   | < 5 %  | 5–20 %  | > 20 % (swapping / reclaim) |
| IO       | < 10 % | 10–40 % | > 40 %                      |

The verdict names the worst resource and the top contributor to it:

- **CPU:** the app with the highest CPU % over the last sample.
- **Memory:** the app with the largest RSS growth, else the largest RSS. Swap-in rate is shown.
- **IO:** the app with the highest `read_bytes + write_bytes` rate (`/proc/<pid>/io`). The rate is visible only for your own processes. Other users' IO shows as "a system process" with the device's busy % from `/proc/diskstats`.
- **Heat:** if a CPU or GPU sensor is within 5 °C of its critical threshold, or the CPU runs well below its max frequency while hot, the verdict says "Running hot, the CPU is throttling".
- **Calm:** "Nothing is holding the system back."

Without PSI (kernels built without it), the verdict falls back to CPU %, memory available, and the disk busy %.

### Meters

| Meter                  | Source                                                                                                                                                                                | Notes                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| CPU total and per core | `/proc/stat` deltas                                                                                                                                                                   | Plus load average, and frequency from `/sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq`                                    |
| Memory                 | `/proc/meminfo`                                                                                                                                                                       | Used = `MemTotal − MemAvailable` (not "free", which counts cache as used); swap used, swap-in/out per second from `/proc/vmstat` |
| Disk                   | `/proc/diskstats` deltas                                                                                                                                                              | Read / write MB/s and busy % per physical disk (partitions and loop devices hidden)                                              |
| Network                | `/proc/net/dev` deltas                                                                                                                                                                | Down / up per real interface (bridges, `veth`, `lo` hidden)                                                                      |
| Temperatures           | `/sys/class/hwmon/*/temp*_input` + `_label` + `_crit`                                                                                                                                 | CPU package (`k10temp`, `coretemp`), NVMe, GPU (`amdgpu`), motherboard (`nct*`)                                                  |
| GPU                    | AMD: `/sys/class/drm/card*/device/gpu_busy_percent`, `mem_info_vram_used`. NVIDIA: `nvidia-smi --query-gpu=utilization.gpu,memory.used,temperature.gpu --format=csv,noheader,nounits` | NVIDIA polled at most every 2 s (`nvidia-smi` takes ~30 ms)                                                                      |
| Battery                | `/sys/class/power_supply/BAT*`                                                                                                                                                        | %, draw in W, time to empty                                                                                                      |

Each meter keeps the last 60 samples for a `<nuxy-sparkline>` (ui-default).

### Apps and processes

- **By app (default):** processes grouped by desktop app.
  - The group comes from the systemd scope GNOME and KDE create per launched app (`app-gnome-firefox-1234.scope` in `/proc/<pid>/cgroup`).
  - Fallbacks: the executable name, then the parent chain.
  - A row shows the app name and icon (from the `.desktop` file when found), CPU %, memory, IO rate and the process count.
- **By process:** the flat list.
- **Sort:** memory (default, it moves far less than CPU), CPU or IO; Tab cycles. The responsible app from the verdict is tagged “Cause” but keeps its place.

### Keyboard Shortcuts

| Key              | Action                                                                        |
| ---------------- | ----------------------------------------------------------------------------- |
| `↑` `↓`          | Move through apps / processes (hold to repeat)                                |
| `→` / `←`        | Expand / collapse an app's processes                                          |
| `Tab`            | Cycle the sort: memory → CPU → IO                                             |
| `Ctrl` `G`       | Toggle grouping: by app ↔ by process                                          |
| `Ctrl` `D`       | Toggle the view: minimal ↔ detailed                                           |
| `Del` (hold)     | Stop the app or process (SIGTERM; a scope or unit is stopped through systemd) |
| `⇧` `Del` (hold) | Force-stop (SIGKILL)                                                          |
| `Space`          | Pause / resume sampling (freeze the view to read it)                          |
| `Ctrl` `C`       | Copy the PID, or the app's PIDs                                               |

The query filters by app name, process name or command line.

### Examples

**Example 1 — "Why is everything slow?"** The verdict says "Disk is the bottleneck (IO pressure 84 %). Biggest reader: `baloo_file`". Hold `Del` on it.

**Example 2 — Fans spinning:** "CPU is the bottleneck (62 %). Top: Firefox, 180 % CPU (31 processes)". Expand it to find the one tab process at 170 %.

**Example 3 — Memory:** "Memory is tight: 0.4 GB available, swapping 120 MB/s. Biggest: `node` (11.2 GB, growing)". A leaking dev server, stopped with one hold.

---

## Settings

| Key                 | Type   | Default | Description                                                |
| ------------------- | ------ | ------- | ---------------------------------------------------------- |
| `intervalMs`        | select | `1000`  | Sampling interval while open: `500`, `1000`, `2000`        |
| `groupByApp`        | toggle | `true`  | Group processes by app                                     |
| `detailedView`      | toggle | `false` | Open in the detailed view (meters, PID and user columns)   |
| `showGlance`        | toggle | `true`  | Show the one-line summary on the home page                 |
| `temperatureUnit`   | select | `c`     | `c` or `f`                                                 |
| `showKernelThreads` | toggle | `false` | Include kernel threads (`[kworker/…]`) in the process view |

---

## Permissions

| Permission | Used for                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `fs`       | Reading `/proc` and `/sys` with `core.fs.readMany` (meters, PSI, sensors, every process), `.desktop` names                                      |
| `shell`    | Stopping (`kill`, `systemctl --user stop`, `docker stop`, `pkexec`), all under `timeout`; `nvidia-smi` when an NVIDIA card is present and awake |

---

## Privacy & Safety

- **Reads only.** The single exception is stopping, which needs a hold, and uses the protected list shared with Port Finder: PID 1, Nuxy, the compositor and session, kernel threads.
- **Command lines are masked** (passwords, tokens) in the details panel and on copy.
- **Nothing leaves the machine.** No network permission.

---

## Performance

- **Process stats in one call.** Reading `/proc/<pid>/stat`, `/status` and `/io` through `core.fs.readFile` would be ~1 500 calls per second for 500 processes. Instead each sample is one `core.fs.readMany` (kernel API added for this tool, see [Decisions](#decisions)):
  - every process's `stat` and `io`, plus the meters, PSI, sensors, cpufreq, GPU and battery files;
  - `status`, `cgroup` and `cmdline` only for processes not seen before (cached by PID and start time);
  - `readMany` reads synchronously in the extension's own worker: nothing reaches the Electron main thread.
- **Slow sensors.** Some hwmon reads are bus transactions: the NVMe composite temperature took 9 ms, DIMM (`spd5118`) and Wi-Fi sensors 1–3 ms each. DIMM, Wi-Fi and USB-controller sensors are not read at all; the NVMe sensor at most every 5 s.
- **Measured** on the development machine (32 threads, ~840 processes): one steady snapshot is ~17 ms wall / ~20 ms CPU in the worker, of which ~10 ms are the `/proc` reads (`stat` + `io` of every process: the floor) and ~3 ms building rows and stop plans; the rest is the `nvidia-smi` spawn every 2 s. The first snapshot after opening adds hardware discovery and a 250 ms warm-up sample so its rates are real. Above the 10 ms first budget; acceptable since it only runs while the tool is open.
- **NVIDIA:** `nvidia-smi` at most every 2 s, under `timeout 2`, only when a card is bound to the `nvidia` driver, and never when its runtime PM status is `suspended` (it would wake a laptop's sleeping dGPU). Not installed: tried once per session.
- **Lifecycle:**
  - The backend has no timer. The frontend polls `snapshot` at `intervalMs` while the tool is connected, not paused and the window is visible; `disconnect()` clears the timer and calls `stop`, which drops every sample and cache.
  - The glance never samples.
  - The lesson from the clipboard incident (see changelog 2026-11-24) applies: **no periodic expensive work while the user is not looking.**

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

---

## Platform & Environment

| Platform | Supported | Notes                                                                               |
| -------- | --------- | ----------------------------------------------------------------------------------- |
| Linux    | Yes       | PSI needs kernel ≥ 4.20 with `CONFIG_PSI` (default on Arch, Fedora, Ubuntu ≥ 20.04) |
| macOS    | Later     | `host_statistics`, `ps`, `powermetrics` (needs root)                                |

App grouping by scope works on GNOME and KDE (both start apps in `app-*.scope` units). Elsewhere processes are grouped by executable.

---

## Requirements

None beyond the kernel. `nvidia-smi` is used when present (NVIDIA driver).

---

## Cross-Extension Integration

- **Port Finder:** shares `extensions/shared/process.ts` (stop plans, protected list, masking). Planned: the details list the process's listening ports, with "Open in Port Finder".
- **Disk Usage** (planned): when the disk is nearly full and IO pressure is high, the verdict links to Disk Usage.

---

## Architecture

```
system-monitor/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-system-monitor.ts  types.ts
  utils/
    sampler.ts        hardware discovery + one batched readMany per sample → RawSample
    parse-stat.ts     /proc/stat → per-CPU jiffies; /proc/loadavg
    parse-meminfo.ts  /proc/meminfo, /proc/vmstat
    parse-diskstats.ts  parse-net-dev.ts
    parse-psi.ts      /proc/pressure/* → { some: {avg10, avg60, avg300, total}, full }
    parse-proc.ts     /proc/<pid>/stat, status, io, cmdline
    parse-hwmon.ts    sensors → { label, kind, celsius, crit }; CPU package; key sensors
    parse-gpu.ts      AMD sysfs, nvidia-smi CSV
    parse-battery.ts  power_supply uevent (system battery only)
    rates.ts          two samples → rates (counter wrap, CPU hot-plug, PID reuse by start time)
    group.ts          cgroup → app / service / container / executable; .desktop names
    rows.ts           app and process rows, sort, filter, pin, stop plans (shared/process.ts)
    verdict.ts        PSI + rates + apps + sensors → Verdict
    ring.ts           fixed-size sample history
    format.ts  ipc.ts
```

- **IPC (private):** `start` (new session), `snapshot({ query, sort, groupByApp, expanded })` → `View` (samples on demand), `stop` (drop the session), `stopProcess({ target, force })`. **Public:** `eval` (glance and omnibar keywords), `open`.
- **PID reuse:** a PID is matched with its start time (`/proc/<pid>/stat` field 22), so a recycled PID never inherits another process's counters, and `stopProcess` re-reads the start time right before signalling.

---

## Implementation Phases

| Phase | Scope                                                                           | Done when                                                                   |
| ----- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1     | CPU, memory, PSI verdict, process list (flat), sort, stop, glance               | **Done.** Manual check left: a CPU hog, a memory hog and a big `dd` in turn |
| 2     | Group by app, disk, network, temperatures, IO per process, throttling detection | **Done.** Firefox shows as one row (tested with GNOME scopes)               |
| 3     | GPU (AMD sysfs, NVIDIA), battery, sparklines (`nuxy-sparkline` in ui-default)   | **Done**                                                                    |

---

## Test Plan

Fixtures are real files from the development machine (AMD desktop with an AMD iGPU and an NVIDIA card, GNOME, Docker, ghostty), trimmed, plus hand-made variants for the cases this machine cannot show (Intel laptop battery and `coretemp`, a kernel without PSI, KDE and Flatpak scopes).

- **Parsers** (`tests/parse.test.ts`):
  - `/proc/stat`: aggregate and per-core busy/total jiffies; per-core index survives an offline CPU (`cpu0`, `cpu2`).
  - `/proc/meminfo`, `/proc/vmstat`: used = `MemTotal − MemAvailable`; swap; `pswpin` / `pswpout`.
  - `/proc/diskstats`: whole disks only (`sda`, `nvme0n1`, `vda`, `mmcblk0`); partitions, `loop`, `zram`, `dm-` hidden.
  - `/proc/net/dev`: real interfaces only; `lo`, `veth*`, `br-*`, `docker0`, `virbr0` hidden; `wg0` kept.
  - `/proc/pressure/*`: `some` and `full` lines; `full` missing (old CPU file); a missing file is "no PSI".
  - `/proc/<pid>/stat`: a `comm` with spaces and parentheses (`(sd-pam)`, `tmux: server`), utime + stime, start time, RSS pages, ppid / pgid / sid.
  - `/proc/<pid>/status` (UID, `VmRSS`), `/proc/<pid>/io`, `/proc/<pid>/cmdline` (NUL-separated, empty for kernel threads).
  - hwmon: sensor kind from the chip (`k10temp`, `coretemp` → CPU; `amdgpu` → GPU; `nvme`; `nct*` → board), the CPU package sensor (`Tctl`, `Package id 0`), `_crit` when present.
  - GPU: AMD sysfs (`gpu_busy_percent`, VRAM), `nvidia-smi` CSV (decimal temperature, `[N/A]` fields, several GPUs).
  - Battery: `uevent` of a laptop battery (`POWER_NOW` or `CURRENT_NOW × VOLTAGE_NOW`, energy or charge); a mouse battery (`SCOPE=Device`) is not "the battery".
- **`rates`** (`tests/rates.test.ts`): CPU % from jiffy deltas (total and per core); counter wrap-around gives 0, never a negative rate; a CPU going offline between samples; a process exiting between samples; PID reuse (same PID, new start time → no rate from the old process); disk busy % from `io_ticks`; swap-in bytes per second.
- **`group`** (`tests/group.test.ts`): GNOME `app-gnome-firefox-1234.scope`, escaped ids (`app-gnome-org.gnome.Nautilus-5.scope`, `\x2d`), KDE `app-org.kde.konsole@a1b2.service` and `app-org.kde.dolphin-a1b2c3.scope`, Flatpak `app-flatpak-org.mozilla.firefox-77.scope`, Snap `snap.firefox.firefox-<uuid>.scope`, a terminal-launched process (ghostty `app-ghostty-surface-transient-*.scope`, GNOME Terminal `vte-spawn-*.scope` → grouped by executable), user and system services, Docker / Podman containers, kernel threads, cgroup v1 `name=systemd` lines; `.desktop` `Name=` with a localized `Name[tr]=`.
- **`verdict`** (`tests/verdict.test.ts`):
  - One case per resource from PSI (CPU, memory, IO), with its culprit.
  - No PSI: CPU %, memory available, disk busy % fallbacks.
  - All calm.
  - Heat: a sensor within 5 °C of its critical value; throttling (hot and the clock well below its maximum) wins over a busy resource.
  - Ties: memory pressure beats CPU when both are high (swapping causes CPU stalls); memory beats IO.
  - IO from other users' processes: "a system process" with the busiest disk.
  - Memory culprit: the group whose RSS grows, else the largest.
- **`ring`**: fixed size 60, oldest dropped, `values()` oldest first.
- **Rows** (`tests/rows.test.ts`): group and flat views, sort by CPU / memory / IO, filter by app name, process name or command line, sections (apps → background → system) with the sort inside each, culprit tagged in place, kernel threads hidden by default, command lines masked, stop blocked for a group that contains a protected process (Nuxy's own scope, the session).
- **Sampler** (`tests/sampler.test.ts`): the whole sample is a fixed number of `core.fs.readMany` calls whatever the number of processes (no host call per process); identity files (`status`, `cgroup`, `cmdline`) are read once per process, not every sample.
- **Backend** (`tests/backend.test.ts`):
  - Lifecycle: no timer exists in the backend; `snapshot` samples on demand, `stop` drops the state. The glance does not sample processes (only `loadavg`, `meminfo`, `pressure/*` in one `readMany`) and answers with no shell call.
  - Stop: SIGTERM / SIGKILL through `extensions/shared/process.ts`; an app scope or a user service is stopped with `systemctl --user stop`; a container with `docker stop`; the protected list (PID 1, Nuxy, the session, kernel threads) is refused; every command runs under `timeout`.
  - NVIDIA: `nvidia-smi` runs only when an NVIDIA card is bound to the `nvidia` driver and awake, at most every 2 s, under `timeout`.
- **Controller** (`tests/controller.test.ts`): polls only while connected and visible, Space pauses, no timer after `disconnect()`; Tab cycles the sort, Ctrl+G toggles grouping, → / ← expand and collapse, stop actions are `trigger: 'hold'`.
- **Locales**: tr and ja have every English key; every block reason has a message.
- **Smoke** (manual, `node` script): parse this machine's real `/proc`, PSI, cgroups and sysfs and print the verdict, the top app groups, GPU and battery detection. Never signals a process.

---

## Decisions

- **`core.fs.readMany(paths, { maxBytes })`: yes** (kernel API). One call returns every file, in order, with a per-path `error` instead of failing the call; at most 4096 paths, each cut at `maxBytes` (default 64 KiB, at most 1 MiB, `truncated: true`). Gated on the `fs` permission. It reads **in the extension's worker**, like `core.fs.readFile`, not through a main-process host channel: 3 276 `/proc` reads cost ~20 ms synchronously, or ~60 ms wall / 130 ms CPU with async reads, and either would land on the Electron main thread every second. There is therefore no host channel and no main-process permission entry for it.
- **`nuxy-sparkline`: yes**, in ui-default (shadow DOM like `nuxy-progress-bar`, the other drawn primitive). 60 points by default, right-aligned, `null` breaks the line, theme token color, optional fill. Listed in the UI Gallery.
- **Sampling is pull-based:** the backend samples when the frontend asks (`snapshot`), so no backend timer can outlive the tool. A previous sample older than 10 s is not used for rates.
- **Verdict priority:** the highest level wins; at the same level memory beats IO beats CPU. A throttling CPU (hot and below 70 % of its maximum clock) wins over everything; a hot sensor without throttling is reported when nothing is a bottleneck. Hot = within 5 °C of `_crit`, or 95 °C for a CPU / GPU sensor without one (AMD `Tctl`).
- **Fallback without PSI:** CPU % (busy ≥ 70, bottleneck ≥ 90), used memory (> 85 / > 95 %), busiest disk (≥ 50 / ≥ 90 %).
- **IO culprit:** the biggest visible reader / writer (≥ 512 KB/s); else the app with processes in state D; else "a system process" with the busiest disk. When IO pressure is high but no disk is above 10 % busy, the verdict says the wait is elsewhere (network share, FUSE mount, stuck device). This is the case on the development machine: PSI IO ~85 % with idle disks and no process in state D.
- **Memory culprit:** the app whose RSS grew ≥ 64 MB over the last 10 samples, else the largest.
- **Grouping:** `app[-<launcher>]-<id>-<random>.scope` / `app-<id>@<random>.service` (GNOME, KDE, Flatpak), `snap.<name>.*.scope`, then services (user and system), Docker / Podman containers, kernel threads; everything else, including terminal surfaces (`app-ghostty-surface-transient-*`, `vte-spawn-*`) and login sessions, groups by executable (`comm`). App names come from the `.desktop` file (localized `Name[xx]`); icons from `.desktop` files are not shown (they are theme icons, not icon-pack names).
- **Stopping a whole app** goes through what holds it: `systemctl --user stop <scope>` (or the user / system service, `pkexec` for a system one), `docker stop` / `podman stop` for a container. Force-stopping a scope or service is refused (`no-force`): expand it and force-stop one process. A group by executable is not stoppable as a whole (unrelated processes), unless it has a single process. A group that contains any protected process (Nuxy's own scope, the session) is refused. All plans come from `extensions/shared/process.ts`; every command runs under `timeout` (5 s signal, 30 s unit, 40 s container, 120 s `pkexec`). The stop does not wait for the process to exit; the next sample shows the result.
- **Glance:** load average instead of CPU % (a CPU % needs two samples), and no app name (that needs a process scan). Shows a pressure only at the bottleneck level.
- **Space** pauses only while the list has focus or the query is empty (otherwise it types). **Ctrl+G** grouping is per session; the setting is the default.
- **Battery:** `type=Battery` and not `scope=Device` (a wireless mouse is not the system battery).
- **Deferred:** listening ports in a details panel and "Open in Port Finder", the Disk Usage link, `.desktop` icons, macOS.

---

## Manifest Reference

```json
{
  "id": "com.nuxy.system-monitor",
  "name": "System Monitor",
  "version": "0.1.0",
  "type": "tool",
  "category": "system",
  "icon": "chip",
  "providerGlance": true,
  "permissions": ["fs", "shell"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval", "open"],
    "samples": { "eval": { "text": "cpu" }, "open": {} }
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-system-monitor",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
