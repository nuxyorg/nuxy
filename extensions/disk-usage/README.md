<!-- cspell:words alanı analysers btrfs cacache coredump coredumpctl Coredumps coreutils devtmpfs Filelight findutils fstype journalctl osascript paccache pkexec timeshift tmpfs xdev -->

# Disk Usage

> Shows what fills the disk, lets you walk folders biggest-first from the keyboard, and finds the space you can safely get back: caches, old `node_modules`, forgotten downloads, the trash, container images, snapshots.

> **Status: phases 1–3 implemented** (the low-space notice is a provider glance, not a notification). See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool`
**Version:** 0.1.0
**ID:** `com.nuxy.disk-usage`
**Permissions:** `fs` `shell` `storage`

---

## Overview

"Disk full" warnings always come at the worst moment. Graphical analysers (Baobab, Filelight) draw beautiful rings, but leave the hard question open: _what can I delete without breaking anything?_

Disk Usage answers both questions:

- **Where:** partitions first, then any folder by size with the arrow keys, plus a "largest files" view.
- **What is safe:** a **Reclaimable** view that knows the usual space hogs on a Linux developer machine. Each one comes with what it is, how much it holds, and what removing it costs ("pnpm downloads the packages again when needed"). It uses each tool's own clean-up command where one exists (`pnpm store prune`, `docker system prune`, `journalctl --vacuum-time`), because those know what is still in use.

Nothing is ever deleted outright: files go to the trash, and commands are shown before they run.

---

## Extension Type

### `tool`

A list sorted by size with a breadcrumb for the current path, and a details panel for the selected entry.

---

## Usage

### Activation

Select **Disk Usage**, or type `disk`, `space`, `du`, `storage`, `disk alanı`, `yer`. The first screen shows the partitions and, at the top, the Reclaimable total ("≈ 23 GB can be freed").

### Views

| View              | Shows                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Partitions**    | Real filesystems only (no `tmpfs`, `squashfs`, `overlay`): mount point, type, size, used, free, a fill bar. From `df -B1 --output=source,fstype,size,used,avail,target -x tmpfs -x devtmpfs -x squashfs -x overlay` |
| **Folder**        | Children of the current folder by size, with % of parent, item count and last-modified. Enter opens a folder, Backspace walks up                                                                                    |
| **Largest files** | The 100 biggest files under the current folder (`find -xdev -type f -size +50M -printf '%s\t%T@\t%p\n'`), with age                                                                                                  |
| **Reclaimable**   | Known space hogs, sized, each with an explanation and its clean-up action                                                                                                                                           |

### Reclaimable candidates

| Candidate                        | Found at / measured by                                                                                         | Clean-up                                                           | Cost of removing                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| Trash                            | `~/.local/share/Trash`                                                                                         | `gio trash --empty`                                                | Files are gone for good                         |
| User caches                      | `~/.cache/*`, per app                                                                                          | Move the app's cache folder to the trash                           | Apps rebuild caches; first starts are slower    |
| Stale `node_modules`             | Under `$HOME`, project untouched for N days (the newest mtime of the project's sources, not of `node_modules`) | Move to the trash                                                  | `pnpm install` / `npm ci` brings them back      |
| pnpm store                       | `pnpm store path`                                                                                              | `pnpm store prune` (removes only unreferenced packages)            | Re-download when a removed version is needed    |
| npm / yarn / bun caches          | `~/.npm/_cacache`, `~/.cache/yarn`, `~/.bun/install/cache`                                                     | `npm cache clean --force`, `yarn cache clean`, …                   | Re-download                                     |
| Cargo / Go / pip / Gradle caches | `~/.cargo/registry`, `~/go/pkg/mod`, `~/.cache/pip`, `~/.gradle/caches`                                        | Each tool's command, or the trash                                  | Re-download, rebuild                            |
| Rust `target/` dirs              | Under `$HOME`, untouched for N days                                                                            | Move to the trash                                                  | Full rebuild                                    |
| Old downloads                    | `~/Downloads`, files older than 90 days                                                                        | Move to the trash (per file, reviewed)                             | —                                               |
| Journal logs                     | `journalctl --disk-usage`                                                                                      | `journalctl --vacuum-time=2weeks` (needs privileges, via `pkexec`) | Older system logs are lost                      |
| Coredumps                        | `coredumpctl list`, `/var/lib/systemd/coredump`                                                                | `pkexec` removal                                                   | Crash data for debugging is lost                |
| Flatpak                          | `flatpak list --unused`                                                                                        | `flatpak uninstall --unused`                                       | Runtimes no installed app uses                  |
| Docker / Podman                  | `docker system df`                                                                                             | `docker system prune` (or `-a` with a separate hold)               | Unused images re-download; build cache rebuilds |
| Package cache                    | `/var/cache/pacman/pkg` (`paccache -rk1`), `/var/cache/apt/archives` (`apt clean`), dnf                        | Through `pkexec`                                                   | Downgrading needs a download                    |
| Old kernels / snapshots          | btrfs: `snapper list` / `timeshift --list`                                                                     | Shown with instructions, never run                                 | Rollback points are lost                        |

Each row shows the size, the command (verbatim) and the cost. The action is a **hold**. Candidates that need root say so, and run through `pkexec` with the exact command named.

### "Used ≠ sum of folders"

When `df` reports noticeably more used space than the folders add up to, the tool explains why instead of leaving a mystery:

- **btrfs snapshots** (snapper, timeshift) hold old copies of changed files, and `du` does not see them.
- **Deleted-but-open files** (`lsof +L1`): a process still holds a deleted log, and the space returns when it exits. The row names the process.
- **Reserved blocks** on ext4 (5 % for root by default): size − used − free from `df`, shown as **Reserved for root** in the partition details. Fill percentages count them as df does (used ÷ (used + free), rounded up), so Disk Usage and PC Health show the same number.
- **Other users' files and unreadable folders,** which `du` cannot count.

### Keyboard Shortcuts

| Key                       | Action                                                                       |
| ------------------------- | ---------------------------------------------------------------------------- |
| `↑` `↓`                   | Move through the list (hold to repeat)                                       |
| `Enter`                   | Open the folder (on a candidate: show what it contains)                      |
| `Backspace` (empty query) | Up one level                                                                 |
| `→`                       | Focus the right panel, only when it overflows; `↑` `↓` then scroll it        |
| `←` / `Esc`               | Back to the list (from the focused right panel)                              |
| `Del` (hold)              | Move to the trash, or run the candidate's clean-up                           |
| `Ctrl` `O`                | Show in the file manager                                                     |
| `Ctrl` `C`                | Copy the path                                                                |
| `Ctrl` `R`                | Rescan the current folder                                                    |
| `Ctrl` `K`                | In a folder: Show largest files, Show reclaimable space                      |
| `Esc`                     | Cancel a running scan; in Reclaimable / Items / Largest files: back one view |

The query filters the current list by name.

### Examples

**Example 1:** `/home` is 96 % full. Reclaimable shows "38 stale `node_modules` · 21 GB", "Docker build cache · 14 GB", "Trash · 6 GB". Three holds later, 41 GB are free.

**Example 2:** `df` says 480 GB used, but the folders add up to 310 GB. The notice explains: "btrfs snapshots hold ≈ 170 GB (snapper: 24 snapshots)".

**Example 3:** Largest files under `~/Videos` → a forgotten 38 GB screen recording from last year.

---

## Settings

| Key                | Type   | Default | Description                                                                                   |
| ------------------ | ------ | ------- | --------------------------------------------------------------------------------------------- |
| `staleDays`        | select | `30`    | Age after which `node_modules` / `target` count as reclaimable                                |
| `oldDownloadsDays` | select | `90`    | Age for "old downloads"                                                                       |
| `crossFilesystems` | toggle | `false` | Follow mount points inside a scanned folder                                                   |
| `showHidden`       | toggle | `true`  | Include dot-folders                                                                           |
| `lowSpaceWarning`  | toggle | `true`  | A launcher glance line when a partition passes 95 % (one `df -l` call, once per disk per day) |

---

## Permissions

| Permission | Used for                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------ |
| `fs`       | Folder listings, `stat` for ages, reading `/proc/mounts`                                   |
| `shell`    | `df`, `du`, `find`, `gio trash`, the clean-up commands, `pkexec`, opening the file manager |
| `storage`  | The last scan per folder (instant first view, then refreshed)                              |

The optional low-space warning also needs `notifications`.

---

## Privacy & Safety

- **Never deletes outright.** Files and folders go to the trash (`gio trash`). Clean-ups use the owning tool's own command, which knows what is still in use.
- **Every destructive action is a hold,** and shows the exact command first.
- **Protected paths** can never be trashed: `/`, `/usr`, `/etc`, `/boot`, `/var/lib`, `$HOME` itself, any mount point, and anything outside `$HOME` without `pkexec`.
- **No scanning of other users' homes.**

---

## Performance

- **Scans are background jobs.** `du` runs through `core.shell.spawn` and streams. The list fills as directories finish, the breadcrumb shows the folder being read, and `Esc` (or leaving the tool) kills it.
- **Deep scan, multi-folder cache.** One pass covers several levels (`du` / `dust` `--max-depth=4`; `gdu` walks the full tree). Every folder found is written to `storage`, so opening a child is often instant ("scanned 2 min ago"). Opening a child under a still-running parent keeps that job and slices its tree instead of cancelling.
- **Async listing.** `readDir` names show immediately with unknown sizes (`—`); bytes fill in as the scanner streams.
- **Faster scanners:** if `gdu` or `dust` is installed, they are used for the first scan (parallel, several times faster on SSDs). The output parsers are per tool.
- **Reclaimable** runs its probes in parallel, each with a 10 s timeout.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

Sizes use decimal units (GB), as file managers and `df -H` do. A setting for binary units (GiB) can come later.

---

## Platform & Environment

| Platform | Supported | Notes                                                                          |
| -------- | --------- | ------------------------------------------------------------------------------ |
| Linux    | Yes       | GNU coreutils                                                                  |
| macOS    | Later     | BSD `du` lacks `-b`: use `-k` and convert; no `gio` (use `osascript` to trash) |

---

## Requirements

| Requirement                                    | Notes                                                 |
| ---------------------------------------------- | ----------------------------------------------------- |
| GNU coreutils / findutils (`du`, `df`, `find`) | Present on all mainstream distributions               |
| `gio` (GLib)                                   | Moving to the trash; without it, deleting is disabled |
| `gdu` / `dust`                                 | Optional: faster scans                                |

---

## Cross-Extension Integration

- **System Monitor:** when IO pressure is high and a disk is nearly full, its verdict links here.
- **Package Manager:** "install `gdu`" for faster scans (`openTool('com.nuxy.packages', 'gdu')`).

---

## Architecture

```
disk-usage/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-disk-usage.ts  types.ts
  utils/
    parse-df.ts        parse-du.ts (NUL-safe: du -0)   parse-find.ts   parse-gdu.ts
    scan.ts            spawn + stream + cancel + cache
    candidates/        one file per candidate: trash.ts, node-modules.ts, pnpm.ts, docker.ts, journal.ts, …
                       each: { id, probe(ctx) → { bytes, items?, note? } | null, cleanup(ctx) → Plan }
    guard.ts           protected-path rules
    discrepancy.ts     df vs du explanation (snapshots, deleted-open files, reserved blocks)
```

- **Candidates are plugins:** adding one is a file with `probe` and `cleanup` plus tests, nothing else.
- **Plans as data,** as in Port Finder: `cleanup` returns `{ command, args, elevated, description }`. The backend executes only plans that pass `guard.ts`.
- **IPC (private):** `partitions`; `scan({ path })` → job id; `scanStatus(id)`; `cancel(id)`; `largest({ path })`; `candidates`; `cleanup({ id, items? })`; `trash({ path })`. **Public:** `eval`, `open`, and `diagSummary` for the PC Health hub: the fullest local partition and the last known reclaimable total. It never scans or probes (`extensions/shared/diag-summary.ts`).

---

## Implementation Phases

| Phase | Scope                                                                                           | Done when                                                               |
| ----- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1     | Partitions, folder walk, cancelable streaming scan, cache, trash with guard                     | Scanning `$HOME` can be cancelled; trashing `/usr` is impossible (test) |
| 2     | Reclaimable: trash, caches, `node_modules`, pnpm / npm, Docker, journal, Flatpak; largest files | Each candidate has fixture tests for probe and plan                     |
| 3     | `df` vs `du` explanation, old downloads review, `gdu` / `dust`, low-space notification          | —                                                                       |

---

## Test Plan

- **Parsers:** `du -0` names with newlines and spaces, permission-denied lines on stderr, `df` with bind mounts, `gdu` JSON.
- **`guard`:** every protected path, symlinks pointing into protected paths, `..` traversal, other mounts.
- **Candidates:** probes against fake directory trees (`core.fs` mocked); the stale check uses the project's sources, not `node_modules`' own mtime; plans contain the exact expected commands.
- **Scan:** streaming partial results, deep multi-folder cache, child navigate without cancelling parent, cancellation kills the process, cache invalidation by age.
- **Discrepancy:** a btrfs fixture with snapshots, a deleted-open file from `lsof +L1` output.

---

## Open Questions

- **Duplicate finder** (same size, then same hash): valuable for photo and video folders, but slow on big trees. Phase 4, opt-in per folder?

---

## Manifest Reference (planned)

```json
{
  "id": "com.nuxy.disk-usage",
  "name": "Disk Usage",
  "version": "0.1.0",
  "type": "tool",
  "category": "system",
  "icon": "archive",
  "permissions": ["fs", "shell", "storage"],
  "capabilities": { "callable": false, "caller": false },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-disk-usage",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
