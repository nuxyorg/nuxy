export const POWER_ACTIONS = ['suspend', 'logout', 'restart', 'shutdown'] as const

export type PowerAction = (typeof POWER_ACTIONS)[number]

export interface PowerCommand {
  cmd: string
  args: string[]
}

export interface PowerCommandOptions {
  /** User-supplied logout command (run through `sh -c`). Empty → auto-detect. */
  logoutCommand?: string | null
}

/**
 * Ends the current graphical session. Prefers the compositor's own exit (Hyprland),
 * then logind's session, then the whole user as a last resort.
 */
const AUTO_LOGOUT_SCRIPT = [
  'if [ -n "$HYPRLAND_INSTANCE_SIGNATURE" ] && command -v hyprctl >/dev/null; then hyprctl dispatch exit',
  'elif [ -n "$XDG_SESSION_ID" ]; then loginctl terminate-session "$XDG_SESSION_ID"',
  'else loginctl terminate-user "$(id -un)"',
  'fi',
].join('; ')

const SYSTEMCTL_VERB: Record<Exclude<PowerAction, 'logout'>, string> = {
  suspend: 'suspend',
  restart: 'reboot',
  shutdown: 'poweroff',
}

export function isPowerAction(value: unknown): value is PowerAction {
  return typeof value === 'string' && (POWER_ACTIONS as readonly string[]).includes(value)
}

/** Actions that end the session or the machine must be confirmed (hold Enter). */
export function requiresConfirm(action: PowerAction): boolean {
  return action !== 'suspend'
}

export function resolvePowerCommand(
  action: PowerAction,
  opts: PowerCommandOptions = {}
): PowerCommand {
  if (action === 'logout') {
    const custom = opts.logoutCommand?.trim()
    return { cmd: 'sh', args: ['-c', custom || AUTO_LOGOUT_SCRIPT] }
  }
  return { cmd: 'systemctl', args: [SYSTEMCTL_VERB[action]] }
}
