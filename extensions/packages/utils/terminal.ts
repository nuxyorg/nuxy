import type { PackageHelper, UpdateKind } from '../types.ts'

export interface TerminalCommand {
  cmd: string
  args: string[]
}

/** Terminals in preference order when `terminal` setting is "auto". */
export const AUTO_TERMINALS = [
  'xdg-terminal-exec',
  'ghostty',
  'alacritty',
  'kitty',
  'foot',
  'wezterm',
  'ptyxis',
  'gnome-terminal',
  'konsole',
  'xfce4-terminal',
  'xterm',
]

/** Prints the first available terminal (honouring $TERMINAL) and exits 0, or exits 1. */
export const TERMINAL_DETECT_SCRIPT = `for t in "$TERMINAL" ${AUTO_TERMINALS.join(' ')}; do [ -n "$t" ] && command -v "$t" >/dev/null 2>&1 && { echo "$t"; exit 0; }; done; exit 1`

const HELPER_COMMAND: Record<PackageHelper, string> = {
  yay: 'yay',
  paru: 'paru',
  pacman: 'sudo pacman',
}

/** Keeps the terminal open after the command so the user can read the result. */
function wrap(command: string): string {
  return `prompt=$1; shift; ${command} -- "$@"; status=$?; echo; printf '%s' "$prompt"; read -r _; exit $status`
}

/**
 * Shell script run inside the terminal. Arguments: `$1` is the "press Enter" prompt,
 * the rest are package targets — passed positionally, never interpolated into the script.
 */
export function buildInstallScript(helper: PackageHelper): string {
  return wrap(`${HELPER_COMMAND[helper]} -S`)
}

/**
 * Reinstalls only the given targets at their latest version (`-S --needed`).
 * A partial upgrade: the UI warns before offering it.
 */
export function buildPartialUpdateScript(helper: PackageHelper): string {
  return wrap(`${HELPER_COMMAND[helper]} -S --needed`)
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

/** Update script run inside the terminal. Its only argument is the "press Enter" prompt ($1). */
export function buildUpdateScript(kind: UpdateKind): string {
  return `prompt=$1; ${UPDATE_COMMANDS[kind]}; status=$?; echo; printf '%s' "$prompt"; read -r _; exit $status`
}

/** Prints each available update tool on its own line (always exits 0). */
export const UPDATE_TOOLS_DETECT_SCRIPT =
  'for c in cachy-update arch-update yay paru pacman fwupdmgr flatpak; do command -v "$c" >/dev/null 2>&1 && echo "$c"; done; exit 0'

/** Removes packages plus dependencies nothing else needs (`-Rs`); pacman asks to confirm. */
export function buildRemoveScript(): string {
  return wrap('sudo pacman -Rs')
}

const DOUBLE_DASH = new Set(['gnome-terminal', 'ptyxis', 'xfce4-terminal'])
const POSITIONAL = new Set(['kitty', 'foot', 'xdg-terminal-exec'])

export function buildTerminalCommand(terminal: string, argv: string[]): TerminalCommand {
  const base = terminal.split('/').pop() ?? terminal
  if (POSITIONAL.has(base)) return { cmd: terminal, args: [...argv] }
  if (DOUBLE_DASH.has(base)) return { cmd: terminal, args: ['--', ...argv] }
  if (base === 'wezterm') return { cmd: terminal, args: ['start', '--', ...argv] }
  return { cmd: terminal, args: ['-e', ...argv] }
}
