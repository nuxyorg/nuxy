import { describe, it, expect } from 'vitest'
import { pasteCommand, pastePlan } from '../utils/paste.ts'

describe('pastePlan', () => {
  it('GNOME Wayland: only ydotool, and the reason when it is missing', () => {
    expect(
      pastePlan({ XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, 'linux')
    ).toEqual({ methods: ['ydotool'], blocker: 'gnome-wayland' })
  })

  it('wlroots and KDE Wayland: wtype, then ydotool', () => {
    for (const desktop of ['sway', 'Hyprland', 'KDE'])
      expect(
        pastePlan({ XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: desktop }, 'linux')
      ).toEqual({ methods: ['wtype', 'ydotool'], blocker: 'missing-tool' })
  })

  it('X11: xdotool; the session is inferred from DISPLAY when unset', () => {
    expect(pastePlan({ XDG_SESSION_TYPE: 'x11' }, 'linux').methods).toEqual(['xdotool'])
    expect(pastePlan({ DISPLAY: ':0' }, 'linux').methods).toEqual(['xdotool'])
    expect(pastePlan({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux').methods).toEqual([
      'wtype',
      'ydotool',
    ])
  })

  it('no display, macOS and other platforms', () => {
    expect(pastePlan({}, 'linux')).toEqual({ methods: [], blocker: 'no-display' })
    expect(pastePlan({}, 'darwin')).toEqual({ methods: ['osascript'], blocker: 'missing-tool' })
    expect(pastePlan({}, 'win32')).toEqual({ methods: [], blocker: 'platform' })
  })
})

describe('pasteCommand', () => {
  it('types only the character, never through a shell', () => {
    expect(pasteCommand('wtype', '✓')).toEqual({ cmd: 'wtype', args: ['--', '✓'] })
    expect(pasteCommand('xdotool', '✓')).toEqual({
      cmd: 'xdotool',
      args: ['type', '--clearmodifiers', '--', '✓'],
    })
  })

  it('ydotool and osascript press the paste shortcut (the character is on the clipboard)', () => {
    expect(pasteCommand('ydotool', '✓')).toEqual({
      cmd: 'ydotool',
      args: ['key', '29:1', '47:1', '47:0', '29:0'],
    })
    expect(pasteCommand('osascript', '✓').cmd).toBe('osascript')
    expect(pasteCommand('osascript', '"; do shell script "x').args.join(' ')).not.toContain('shell')
  })
})
