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

| Check         | Source                                                   |
| ------------- | -------------------------------------------------------- |
| Temperatures  | `/sys/class/hwmon/*/temp*_input` (+ crit)                |
| Fans          | `fan*_input`                                             |
| Battery wear  | power_supply design vs full + cycle count                |
| Drive health  | NVMe sysfs first; else `smartctl -j` (optional `pkexec`) |
| Free space    | `df -B1 -P` (root + home)                                |
| RAID / md     | `/proc/mdstat` + `md/degraded`                           |
| Memory ECC    | EDAC `ce_count` / `ue_count`                             |
| Kernel errors | `journalctl -k -b -p err` pattern scan                   |
| Firmware      | DMI `bios_*` + optional `fwupdmgr get-upgrades`          |

## Activation

Keywords: `health`, `smart`, `ssd`, `temps`, `fan`, `raid`, `sağlık`, …

## Deep links

- System Monitor — live temps / processes
- Disk Usage — reclaim space
- Packages — install `smartmontools`, `nvme-cli`, `fwupd`, …

## Privileges

Never auto-elevates. If SMART needs root, the drives check is skipped with `needsPrivileges`; Ctrl+K offers “Retry SMART with pkexec”.
