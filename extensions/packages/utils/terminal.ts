import { terminalScript } from '../../shared/terminal.ts'
import type { PackageHelper, UpdateKind } from '../types.ts'

const HELPER_COMMAND: Record<PackageHelper, string> = {
  yay: 'yay',
  paru: 'paru',
  pacman: 'sudo pacman',
}

/**
 * Shell script run inside the terminal (see `terminalScript`): `$1` title, `$2` the
 * "press Enter" prompt, the rest package targets — positional, never interpolated.
 */
export function buildInstallScript(helper: PackageHelper): string {
  return terminalScript(`${HELPER_COMMAND[helper]} -S`, { targets: true })
}

/**
 * Reinstalls only the given targets at their latest version (`-S --needed`).
 * A partial upgrade: the UI warns before offering it.
 */
export function buildPartialUpdateScript(helper: PackageHelper): string {
  return terminalScript(`${HELPER_COMMAND[helper]} -S --needed`, { targets: true })
}

export const UPDATE_KINDS: readonly UpdateKind[] = ['system', 'firmware', 'flatpak']

/**
 * `system` uses the distro's own updater when present: `cachy-update` (CachyOS; a
 * symlink to arch-update: news → -Syu incl. AUR → orphans → cache → pacnew → reboot
 * check), else `arch-update`, else an AUR helper, else plain pacman.
 */
const UPDATE_COMMANDS: Record<UpdateKind, string> = {
  system: [
    'if command -v cachy-update >/dev/null 2>&1; then cachy-update',
    'elif command -v arch-update >/dev/null 2>&1; then arch-update',
    'elif command -v yay >/dev/null 2>&1; then yay -Syu',
    'elif command -v paru >/dev/null 2>&1; then paru -Syu',
    'else sudo pacman -Syu; fi',
  ].join('; '),
  // `refresh` fails when metadata is already fresh, so it must not stop the rest.
  // `get-updates` exits non-zero when there is nothing to install.
  firmware: 'fwupdmgr refresh; fwupdmgr get-updates && fwupdmgr update',
  flatpak: 'flatpak update',
}

/** Update script run inside the terminal. Its only arguments are the title and prompt. */
export function buildUpdateScript(kind: UpdateKind): string {
  return terminalScript(UPDATE_COMMANDS[kind])
}

/** Prints each available update tool on its own line (always exits 0). */
export const UPDATE_TOOLS_DETECT_SCRIPT =
  'for c in cachy-update arch-update yay paru pacman fwupdmgr flatpak; do command -v "$c" >/dev/null 2>&1 && echo "$c"; done; exit 0'

/** Removes packages plus dependencies nothing else needs (`-Rs`); pacman asks to confirm. */
export function buildRemoveScript(): string {
  return terminalScript('sudo pacman -Rs', { targets: true })
}
