<!-- cspell:words amdgpu baloo coretemp cpufreq diskstats hwmon kworker loadavg noheader nounits powermetrics sistem sparkline sparklines sysfs yavaş -->

# System Monitor

> Tells you what is slowing the machine down right now: CPU, memory, disk or heat, and which app is responsible. Then it lets you stop that app from the keyboard.

> **Status: planned.** Only this README exists. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ home glance)
**Version:** 0.1.0 (planned)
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

Verdict and meters on the left, the app / process list on the right.

### Home glance

With an empty omnibar, the home page can show one short line:

- `CPU 12 % · RAM 6.1/16 GB` normally.
- `Disk busy · qbittorrent` when a pressure is high.

The glance reads `/proc/loadavg`, `/proc/meminfo` and `/proc/pressure/*` once (no sampling, no process scan) and answers in a few ms. Clicking it opens the tool.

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

Each meter keeps the last 60 samples for a sparkline. This needs a small `nuxy-sparkline` element in ui-default (see [Open Questions](#open-questions)).

### Apps and processes

- **By app (default):** processes grouped by desktop app.
  - The group comes from the systemd scope GNOME and KDE create per launched app (`app-gnome-firefox-1234.scope` in `/proc/<pid>/cgroup`).
  - Fallbacks: the executable name, then the parent chain.
  - A row shows the app name and icon (from the `.desktop` file when found), CPU %, memory, IO rate and the process count.
- **By process:** the flat list.
- **Sort:** CPU, memory or IO (Tab cycles). The responsible app from the verdict is pinned to the top while the verdict lasts.

### Keyboard Shortcuts

| Key              | Action                                                                        |
| ---------------- | ----------------------------------------------------------------------------- |
| `↑` `↓`          | Move through apps / processes (hold to repeat)                                |
| `→` / `←`        | Expand / collapse an app's processes                                          |
| `Tab`            | Cycle the sort: CPU → memory → IO                                             |
| `Ctrl` `G`       | Toggle grouping: by app ↔ by process                                          |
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
| `showGlance`        | toggle | `true`  | Show the one-line summary on the home page                 |
| `temperatureUnit`   | select | `c`     | `c` or `f`                                                 |
| `showKernelThreads` | toggle | `false` | Include kernel threads (`[kworker/…]`) in the process view |

---

## Permissions

| Permission | Used for                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `fs`       | Reading `/proc` and `/sys` (single files: meters, PSI, sensors)                                                                                |
| `shell`    | One batched read of all process stats per sample (see [Performance](#performance)); `kill`, `systemctl --user stop`; `nvidia-smi` when present |

---

## Privacy & Safety

- **Reads only.** The single exception is stopping, which needs a hold, and uses the protected list shared with Port Finder: PID 1, Nuxy, the compositor and session, kernel threads.
- **Command lines are masked** (passwords, tokens) in the details panel and on copy.
- **Nothing leaves the machine.** No network permission.

---

## Performance

- **Process stats in one call.** Reading `/proc/<pid>/stat`, `/status` and `/io` per process through `core.fs` would be ~1 500 host calls per second for 500 processes. Instead, one call per sample:
  - `core.shell.exec('sh', ['-c', 'for p in /proc/[0-9]*; do …; done'])` prints the needed fields of every process in one stream (≈ 3–6 ms, ≈ 150 kB).
  - The parser is pure and fixture-tested.
  - A kernel API for batched file reads (`core.fs.readMany`) would be the cleaner long-term answer (see [Open Questions](#open-questions)).
- **Meters** are six small files per sample, read in one batch as well.
- **Budget:** under 10 ms of work per sample, no allocations kept beyond the 60-sample rings.
- **Lifecycle:**
  - Sampling stops when the tool closes or the window hides.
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

- **Port Finder:** shares `extensions/shared/process.ts` (stop plans, protected list, masking). The details panel lists the process's listening ports, with "Open in Port Finder".
- **Disk Usage:** when the disk is nearly full and IO pressure is high, the verdict links to Disk Usage.

---

## Architecture

```
system-monitor/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-system-monitor.ts  types.ts
  utils/
    sample.ts         one batched read → RawSample
    parse-stat.ts     /proc/stat → per-CPU jiffies
    parse-meminfo.ts  parse-vmstat.ts  parse-diskstats.ts  parse-net-dev.ts
    parse-psi.ts      /proc/pressure/* → { some: {avg10, avg60, avg300, total}, full: … }
    parse-proc.ts     batched per-process stream → ProcSample[]
    parse-hwmon.ts    sensors → { label, value, crit }
    rates.ts          two samples → rates (counter wrap, CPU hot-plug, PID reuse by start time)
    group.ts          processes → apps (scope, desktop file, exe)
    verdict.ts        PSI + rates + apps → Verdict
    ring.ts           fixed-size sample history
```

- **IPC (private):** `start` / `stop` (begin or end sampling), `snapshot` → latest `View`, polled at the sampling interval while open; `stopProcess({ target, force })`. Public: `eval` (glance).
- **PID reuse:** a PID is matched with its start time (`/proc/<pid>/stat` field 22), so a recycled PID never inherits another process's counters.

---

## Implementation Phases

| Phase | Scope                                                                           | Done when                                                                                             |
| ----- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1     | CPU, memory, PSI verdict, process list (flat), sort, stop, glance               | The verdict names the right resource when a CPU hog, a memory hog and a big `dd` run in turn (manual) |
| 2     | Group by app, disk, network, temperatures, IO per process, throttling detection | Firefox shows as one row                                                                              |
| 3     | GPU (AMD sysfs, NVIDIA), battery, sparklines (`nuxy-sparkline` in ui-default)   | —                                                                                                     |

---

## Test Plan

- **Parsers:** fixture files from real machines (AMD + NVIDIA desktop, Intel laptop, a VM without hwmon, a kernel without PSI).
- **`rates`:** counter wrap-around, a CPU going offline, a process exiting between samples, PID reuse.
- **`group`:** scopes from GNOME and KDE, Flatpak (`app-flatpak-*.scope`), Snap, a terminal-launched process (groups under its terminal scope, then falls back to exe), kernel threads.
- **`verdict`:**
  - One case per resource: PSI only, no PSI, all calm, heat and throttling.
  - Ties: memory pressure beats CPU when both are high, because swapping causes CPU stalls.
- **Lifecycle:** no sampling timer exists after `disconnect()`. The glance does not start sampling.
- **Stop:** the protected list, scope stop via `systemctl --user stop`.

---

## Open Questions

- **Batched reads:** should `core.fs` get a `readMany(paths)` kernel API, so extensions like this one do not need `sh -c` to batch `/proc` reads?
- **`nuxy-sparkline`:** a 60-point inline chart in ui-default. Tiny (an SVG polyline) and reusable by Speed Test and Network Doctor's watch mode.

---

## Manifest Reference (planned)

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
    "public": ["eval"],
    "samples": { "eval": { "text": "cpu" } }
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
