<!-- cspell:words smartctl fwupdmgr mdstat hwmon EDAC -->

# PC Health

> One-shot hardware health scan: temperatures, SSD/SMART wear, fans, battery, RAID, ECC, kernel errors, firmware. Complements System Monitor (live meters) and Disk Usage (cleanup).

**Type:** `tool`  
**Version:** 0.1.0  
**ID:** `com.nuxy.pc-health`  
**Permissions:** `fs` `shell` `storage`

## Overview

System Monitor answers “what is slow right now?” PC Health answers “is this machine healthy?” It runs a staged checklist, scores 0–100 (shared `measure.ts` half-mean / half-worst), and names a verdict with a next step (open System Monitor / Disk Usage, copy a command, or install missing packages).

Sampling is Linux-first (`/sys`, `/proc`, optional CLIs). The scan runs only while the tool is open.

## Checks

| Check         | Source                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Temperatures  | `/sys/class/hwmon/*/temp*_input` (+ crit)                                                                                                           |
| Fans          | `fan*_input`                                                                                                                                        |
| Battery wear  | power_supply design vs full + cycle count                                                                                                           |
| Drive health  | Every disk from `smartctl --scan`, each read with `smartctl -j -a` (CrystalDiskInfo-style card per drive); NVMe sysfs only when smartctl is missing |
| Free space    | `df -B1 -P` (root + home)                                                                                                                           |
| RAID / md     | `/proc/mdstat` + `md/degraded`                                                                                                                      |
| Memory ECC    | EDAC `ce_count` / `ue_count`                                                                                                                        |
| Kernel errors | `journalctl -k -b -p err` pattern scan                                                                                                              |
| Firmware      | DMI `bios_*` + optional `fwupdmgr get-upgrades`                                                                                                     |

## Layout and keys

The list on the left holds **Summary** (score ring and verdict), the nine checks, one row per installed diagnostic tool (see **Hub** below), and **History** once there is an earlier scan. The right panel shows the selected row: a check's values plus, for Thermals and Fans, every sensor. A temperature whose chip reports a limit (`tempN_crit`, else `tempN_max`) is a bar from 20 °C to that limit, green → amber (within 5 °C of crit, or above max) → red (at crit), with the limits under it. Sensors with no limit and fans (RPM) stay plain rows.

| Key            | Action                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------ |
| `↑` `↓`        | Move between Summary, the checks, the hub tools and History                                |
| `Enter`        | On a hub row: open that tool                                                               |
| `Enter` / `→`  | Focus the right panel, only when it overflows; `↑` `↓` then scroll it                      |
| `←` / `Esc`    | Back to the list                                                                           |
| `Ctrl` `R`     | Scan again; stops a running scan                                                           |
| `Ctrl` `Enter` | The verdict's next step (copy the command or open the suggested tool). Never starts a scan |

## Hub

Network Doctor, Speed Test and Disk Usage stay separate tools that can be installed alone. When one is installed, PC Health lists it under the checks with its latest result: Network Doctor's verdict and score, Speed Test's speeds and score, Disk Usage's fullest partition and reclaimable space. `Enter` opens the tool.

The backend's `related` channel calls each tool's public `diagSummary` channel through `core.extensions.invoke` (so the manifest has `capabilities.caller: true`). The contract is in `extensions/shared/diag-summary.ts`. A tool that is not installed, fails, or takes more than 3 s to answer is left out. The hub only reads: it never starts a scan or a speed test.

## Activation

Keywords: `health`, `smart`, `ssd`, `temps`, `fan`, `raid`, `sağlık`, …

## Deep links

- System Monitor — live temps / processes
- Disk Usage — reclaim space
- Packages — install `smartmontools`, `nvme-cli`, `fwupd`, …

## Privileges

Never auto-elevates. If SMART needs root, unread disks are still listed ("Not read") and Ctrl+K offers “Retry SMART with pkexec”: one `pkexec sh` loop reads every disk, so there is a single password prompt (device names are passed as arguments, never pasted into the script).

Each drive is judged like CrystalDiskInfo: **Bad** when SMART fails, life used ≥ 95 %, an NVMe critical warning is set or spare falls under its threshold; **Caution** on any reallocated / pending / uncorrectable sector, NVMe media error, or life used ≥ 80 %; else **Good**. The worst drive sets the check's status.
