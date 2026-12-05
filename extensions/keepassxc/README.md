# KeePassXC

> Search a KeePassXC database from the omnibar and copy passwords, usernames and TOTP codes.

**Type:** `tool`  
**Version:** 0.1.0  
**ID:** `com.nuxy.keepassxc`  
**Permissions:** `shell` `fs` `clipboard`

---

## Overview

Helium (and other hardened browsers) keep no passwords of their own, so they live in KeePassXC. This tool opens the same `.kdbx` file through `keepassxc-cli`, so KeePassXC's own audited code decrypts it: Nuxy ships no KDBX parser. Type to filter entries, ↓ to pick one, Enter to copy its password and get the window out of the way.

## Requirements

- `keepassxc` (provides `keepassxc-cli`), `zenity`, `wl-clipboard` (`wl-copy`), `procps` (`pkill`)
- GNOME on Wayland. The screen-lock watch uses `gdbus` and `org.gnome.ScreenSaver`.

## How secrets move

| Secret                | Path                                                        | Reaches Nuxy?                                                                         |
| --------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Master password       | zenity dialog → `sh` → `keepassxc-cli open` stdin           | No                                                                                    |
| Entry password / TOTP | cli stdout → extension worker → `wl-copy --sensitive` stdin | Worker only, for one call; never the frontend, logs, IPC replies, or the command line |
| Username / URL        | cli stdout → worker → frontend                              | Yes (not secret)                                                                      |

`wl-copy --sensitive` sets `x-kde-passwordManagerHint: secret`, so Nuxy's clipboard history (and KDE/GNOME clipboard managers that honor the hint) skip it. `keepassxc-cli clip` is not used: it does not set the hint, and in an interactive session it blocks until its timeout.

The typed query never reaches the cli: entries are listed once (`ls -R -f`) and filtered in the worker. Entry paths are quoted for the cli's own parser; a path with a line break is refused.

## Usage

| Key     | Action                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------- |
| Enter   | Unlock (when locked) / copy password of the selected entry, or of the first result after typing |
| ⇧ Enter | Copy username                                                                                   |
| Ctrl+T  | Copy TOTP                                                                                       |
| Ctrl+O  | Open the entry's URL (http/https only)                                                          |
| Ctrl+R  | Re-read the database                                                                            |
| Ctrl+L  | Lock                                                                                            |

Opening the tool on a locked database shows the unlock dialog at once.

## Settings

| Key                 | Default | Meaning                                                                                            |
| ------------------- | ------- | -------------------------------------------------------------------------------------------------- |
| `databasePath`      | —       | Path of the `.kdbx` file (`~` allowed)                                                             |
| `clearClipboardSec` | `10`    | Clear a copied password / TOTP after this long, if the clipboard still holds a secret (`0`: never) |
| `lockAfterMin`      | `15`    | Lock after this long without using the tool (`0`: never)                                           |
| `lockOnScreenLock`  | `true`  | Lock when the GNOME screen locks                                                                   |

The database also locks when Nuxy exits: closing the session's stdin ends `keepassxc-cli`.

## IPC (private)

`status`, `unlock`, `lock`, `list { query, refresh? }`, `details { path }`, `copy { path, field }`, `openUrl { path }`. No public channels.

## Tests

- `tests/entries.test.ts`: quoting, `ls -R -f` parsing, filtering
- `tests/cli-session.test.ts`: prompt framing, queue, timeout, lock
- `tests/unlock-script.test.ts`: the unlock script under a real `sh` (wrong password must end it)
- `tests/backend.test.ts`, `tests/controller.test.ts`
