import type { DesktopApp, UninstallPlan } from '../types.ts'

/** Pacman package name characters (same spirit as the packages extension). */
const PACKAGE_NAME = /^[a-z0-9@._+][a-z0-9@._+-]*$/i
/** Flatpak app ids are reverse-DNS with at least one dot. */
const FLATPAK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*(\.[A-Za-z0-9][A-Za-z0-9._-]*)+$/

export function isValidPackageName(name: string): boolean {
  return PACKAGE_NAME.test(name) && !name.startsWith('-')
}

export function isValidFlatpakId(id: string): boolean {
  return FLATPAK_ID.test(id)
}

/** From `pacman -Qo path`: owning package name, or null. */
export function parsePacmanOwner(output: string, desktopPath: string): string | null {
  for (const line of output.split('\n')) {
    const m = /^(\S.*) is owned by (\S+) \S+$/.exec(line.trim())
    if (m && m[1] === desktopPath) return m[2]
  }
  return null
}

export type UninstallPlanResult = UninstallPlan | { error: 'snap' | 'noOwner' | 'invalid' }

/**
 * Decides how to uninstall. `pacmanOwner` comes from `pacman -Qo` when already probed.
 * Never invents a package name from `Name=` or basename alone for pacman.
 */
export function planUninstall(app: DesktopApp, pacmanOwner: string | null): UninstallPlanResult {
  if (app.source === 'snap') return { error: 'snap' }

  if (app.source === 'flatpak' || app.flatpakId) {
    const target = app.flatpakId || app.id
    if (!isValidFlatpakId(target)) return { error: 'invalid' }
    return { kind: 'flatpak', target }
  }

  if (pacmanOwner && isValidPackageName(pacmanOwner)) {
    return { kind: 'pacman', target: pacmanOwner }
  }
  return { error: 'noOwner' }
}

function wrap(command: string): string {
  return `prompt=$1; shift; ${command} -- "$@"; status=$?; echo; printf '%s' "$prompt"; read -r _; exit $status`
}

export function buildPacmanRemoveScript(): string {
  return wrap('sudo pacman -Rs')
}

export function buildFlatpakUninstallScript(): string {
  return wrap('flatpak uninstall')
}

export interface TerminalCommand {
  cmd: string
  args: string[]
}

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

export const TERMINAL_DETECT_SCRIPT = `for t in "$TERMINAL" ${AUTO_TERMINALS.join(' ')}; do [ -n "$t" ] && command -v "$t" >/dev/null 2>&1 && { echo "$t"; exit 0; }; done; exit 1`

const DOUBLE_DASH = new Set(['gnome-terminal', 'ptyxis', 'xfce4-terminal'])
const POSITIONAL = new Set(['kitty', 'foot', 'xdg-terminal-exec'])

export function buildTerminalCommand(terminal: string, argv: string[]): TerminalCommand {
  const base = terminal.split('/').pop() ?? terminal
  if (POSITIONAL.has(base)) return { cmd: terminal, args: [...argv] }
  if (DOUBLE_DASH.has(base)) return { cmd: terminal, args: ['--', ...argv] }
  if (base === 'wezterm') return { cmd: terminal, args: ['start', '--', ...argv] }
  return { cmd: terminal, args: ['-e', ...argv] }
}
