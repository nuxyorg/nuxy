/**
 * Opening a terminal for privileged / interactive work (pacman, flatpak, updaters).
 * Shared by Apps (uninstall) and Packages (install, remove, update).
 *
 * Every terminal Nuxy opens shows the Nuxy logo and a title saying what it is for
 * before the command runs, so the user knows why a password prompt appears.
 * Titles and targets are passed as positional arguments, never interpolated into the script.
 */

export interface TerminalCommand {
  cmd: string
  args: string[]
}

/** Terminals in preference order when the `terminal` setting is "auto". */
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

/** Printed at the top of every terminal Nuxy opens. No `'`, `\` or `%` (single-quoted printf arg). */
export const NUXY_LOGO = [
  '███╗   ██╗██╗   ██╗██╗  ██╗██╗   ██╗',
  '████╗  ██║██║   ██║╚██╗██╔╝╚██╗ ██╔╝',
  '██╔██╗ ██║██║   ██║ ╚███╔╝  ╚████╔╝ ',
  '██║╚██╗██║██║   ██║ ██╔██╗   ╚██╔╝  ',
  '██║ ╚████║╚██████╔╝██╔╝ ██╗   ██║   ',
  '╚═╝  ╚═══╝ ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ',
].join('\n')

/**
 * Shell script run inside the terminal. `$1` is the title, `$2` the "press Enter" prompt;
 * with `targets`, the rest are passed to `command` after `--`.
 * Sets the window title, prints the logo and the title, runs the command, then waits.
 */
export function terminalScript(command: string, opts?: { targets?: boolean }): string {
  const run = opts?.targets ? `${command} -- "$@"` : command
  return [
    'title=$1; prompt=$2; shift 2',
    `printf '\\033]0;Nuxy: %s\\007' "$title"`,
    `printf '\\n\\033[1;35m%s\\033[0m\\n\\n' '${NUXY_LOGO}'`,
    `printf '  \\033[1m%s\\033[0m\\n\\n' "$title"`,
    `${run}; status=$?; echo; printf '%s' "$prompt"; read -r _; exit $status`,
  ].join('; ')
}

/** Drops control characters so a title (e.g. a .desktop `Name=`) cannot inject escape sequences. */
export function sanitizeTerminalTitle(title: string): string {
  // eslint-disable-next-line no-control-regex
  return title.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()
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

/** The slice of `CoreContext` that opening a terminal needs. */
export interface TerminalHost {
  settings: { read<T>(key: string): Promise<T | null | undefined> }
  shell: {
    exec(cmd: string, args: string[]): Promise<{ stdout: string; code: number | null }>
    spawn(cmd: string, args: string[]): { onClose(handler: (code: number | null) => void): void }
  }
  logger: { warn(message: string): void }
}

export interface OpenInTerminalOptions {
  /** From {@link terminalScript}. */
  script: string
  /** Shown under the logo and as the window title: what this terminal is for. */
  title: string
  prompt: string
  targets?: string[]
  /** Thrown when the `terminal` setting is "auto" and none is installed. */
  noTerminalMessage: string
  logTag: string
}

/** Resolves the `terminal` setting ("auto" → $TERMINAL / {@link AUTO_TERMINALS}). */
export async function resolveTerminal(
  host: TerminalHost,
  noTerminalMessage: string
): Promise<string> {
  const configured = (await host.settings.read<string>('terminal'))?.trim()
  if (configured && configured !== 'auto') return configured
  const res = await host.shell.exec('sh', ['-c', TERMINAL_DETECT_SCRIPT])
  const found = res.stdout.trim().split('\n')[0]
  if (res.code !== 0 || !found) throw new Error(noTerminalMessage)
  return found
}

export async function openInTerminal(
  host: TerminalHost,
  opts: OpenInTerminalOptions
): Promise<void> {
  const terminal = await resolveTerminal(host, opts.noTerminalMessage)
  const { cmd, args } = buildTerminalCommand(terminal, [
    'sh',
    '-c',
    opts.script,
    'sh',
    sanitizeTerminalTitle(opts.title),
    opts.prompt,
    ...(opts.targets ?? []),
  ])
  const handle = host.shell.spawn(cmd, args)
  handle.onClose((code) => {
    if (code) host.logger.warn(`${opts.logTag}: terminal ${terminal} exited with code ${code}`)
  })
}
