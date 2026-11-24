// cspell:words ydotoold uinput LEFTCTRL
import type { PasteMethod, PastePlan } from '../types.ts'

/**
 * Which programs can type into the window that had focus, in the order to try them.
 * GNOME Wayland offers no virtual-keyboard protocol: only ydotool (with ydotoold and
 * /dev/uinput access) can work there.
 */
export function pastePlan(env: Record<string, string | undefined>, platform: string): PastePlan {
  if (platform === 'darwin') return { methods: ['osascript'], blocker: 'missing-tool' }
  if (platform !== 'linux') return { methods: [], blocker: 'platform' }
  const session =
    env.XDG_SESSION_TYPE?.toLowerCase() ||
    (env.WAYLAND_DISPLAY ? 'wayland' : env.DISPLAY ? 'x11' : '')
  if (session === 'x11') return { methods: ['xdotool'], blocker: 'missing-tool' }
  if (session !== 'wayland') return { methods: [], blocker: 'no-display' }
  if (/gnome/i.test(env.XDG_CURRENT_DESKTOP ?? '')) {
    return { methods: ['ydotool'], blocker: 'gnome-wayland' }
  }
  return { methods: ['wtype', 'ydotool'], blocker: 'missing-tool' }
}

/**
 * The command for one method, as an argument list (never a shell string). wtype and
 * xdotool type the character; ydotool and osascript press the paste shortcut, since the
 * character is already on the clipboard (ydotool cannot type non-ASCII text).
 */
export function pasteCommand(method: PasteMethod, char: string): { cmd: string; args: string[] } {
  switch (method) {
    case 'wtype':
      return { cmd: 'wtype', args: ['--', char] }
    case 'xdotool':
      return { cmd: 'xdotool', args: ['type', '--clearmodifiers', '--', char] }
    case 'ydotool':
      // KEY_LEFTCTRL (29) + KEY_V (47), down then up.
      return { cmd: 'ydotool', args: ['key', '29:1', '47:1', '47:0', '29:0'] }
    case 'osascript':
      return {
        cmd: 'osascript',
        args: ['-e', 'tell application "System Events" to keystroke "v" using command down'],
      }
  }
}
