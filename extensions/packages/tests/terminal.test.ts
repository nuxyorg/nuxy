import { describe, it, expect } from 'vitest'
import {
  buildInstallScript,
  buildPartialUpdateScript,
  buildRemoveScript,
  buildTerminalCommand,
  buildUpdateScript,
  TERMINAL_DETECT_SCRIPT,
  UPDATE_KINDS,
  UPDATE_TOOLS_DETECT_SCRIPT,
} from '../utils/terminal.ts'

describe('buildInstallScript', () => {
  it('runs AUR helpers without sudo on every target passed after the prompt', () => {
    expect(buildInstallScript('yay')).toContain('yay -S -- "$@"')
    expect(buildInstallScript('paru')).toContain('paru -S -- "$@"')
  })

  it('prefixes pacman with sudo', () => {
    expect(buildInstallScript('pacman')).toContain('sudo pacman -S -- "$@"')
  })

  it('takes the "press Enter" prompt as $1 and waits before closing', () => {
    const script = buildInstallScript('yay')
    expect(script).toMatch(/^prompt=\$1; shift; /)
    expect(script).toContain('printf \'%s\' "$prompt"')
    expect(script).toContain('read')
  })
})

describe('buildRemoveScript', () => {
  it('removes with pacman -Rs (also unneeded dependencies), never -Rdd', () => {
    const script = buildRemoveScript()
    expect(script).toContain('sudo pacman -Rs -- "$@"')
    expect(script).not.toContain('dd')
    expect(script).toMatch(/^prompt=\$1; shift; /)
  })
})

describe('buildTerminalCommand', () => {
  const argv = ['sh', '-c', 'echo hi']

  it('uses -e for common terminals', () => {
    expect(buildTerminalCommand('alacritty', argv)).toEqual({
      cmd: 'alacritty',
      args: ['-e', 'sh', '-c', 'echo hi'],
    })
    expect(buildTerminalCommand('ghostty', argv).args[0]).toBe('-e')
  })

  it('uses -- for gnome-terminal and ptyxis', () => {
    expect(buildTerminalCommand('gnome-terminal', argv).args).toEqual(['--', 'sh', '-c', 'echo hi'])
    expect(buildTerminalCommand('ptyxis', argv).args[0]).toBe('--')
  })

  it('passes the command positionally for kitty, foot and xdg-terminal-exec', () => {
    expect(buildTerminalCommand('kitty', argv).args).toEqual(argv)
    expect(buildTerminalCommand('foot', argv).args).toEqual(argv)
    expect(buildTerminalCommand('xdg-terminal-exec', argv).args).toEqual(argv)
  })

  it('uses "start --" for wezterm', () => {
    expect(buildTerminalCommand('wezterm', argv).args).toEqual(['start', '--', ...argv])
  })

  it('resolves terminals given as absolute paths by basename', () => {
    expect(buildTerminalCommand('/usr/bin/kitty', argv)).toEqual({
      cmd: '/usr/bin/kitty',
      args: argv,
    })
  })
})

describe('TERMINAL_DETECT_SCRIPT', () => {
  it('prefers $TERMINAL and xdg-terminal-exec', () => {
    expect(TERMINAL_DETECT_SCRIPT).toContain('"$TERMINAL"')
    expect(TERMINAL_DETECT_SCRIPT.indexOf('xdg-terminal-exec')).toBeLessThan(
      TERMINAL_DETECT_SCRIPT.indexOf('alacritty')
    )
  })
})

describe('buildUpdateScript', () => {
  it('system: prefers cachy-update, then arch-update, yay, paru, sudo pacman (detected in-script)', () => {
    const script = buildUpdateScript('system')
    const order = ['cachy-update', 'arch-update', 'yay -Syu', 'paru -Syu', 'sudo pacman -Syu'].map(
      (c) => script.indexOf(c)
    )
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(script).toContain('command -v cachy-update')
    expect(script).toContain('command -v arch-update')
  })

  it('firmware: refreshes metadata, then updates only when get-updates finds some', () => {
    expect(buildUpdateScript('firmware')).toContain(
      'fwupdmgr refresh; fwupdmgr get-updates && fwupdmgr update'
    )
  })

  it('flatpak: runs flatpak update', () => {
    expect(buildUpdateScript('flatpak')).toContain('flatpak update')
  })

  it.each(UPDATE_KINDS)(
    '%s: takes the prompt as $1, takes no other arguments and waits',
    (kind) => {
      const script = buildUpdateScript(kind)
      expect(script).toMatch(/^prompt=\$1; /)
      expect(script).not.toContain('"$@"')
      expect(script).toContain('printf \'%s\' "$prompt"')
      expect(script).toContain('read -r _')
    }
  )
})

describe('buildPartialUpdateScript', () => {
  it('reinstalls only the given targets with --needed (positional, never interpolated)', () => {
    expect(buildPartialUpdateScript('yay')).toContain('yay -S --needed -- "$@"')
    expect(buildPartialUpdateScript('paru')).toContain('paru -S --needed -- "$@"')
    expect(buildPartialUpdateScript('pacman')).toContain('sudo pacman -S --needed -- "$@"')
    expect(buildPartialUpdateScript('yay')).toMatch(/^prompt=\$1; shift; /)
  })
})

describe('UPDATE_TOOLS_DETECT_SCRIPT', () => {
  it('lists every update tool that exists, one per line', () => {
    for (const tool of ['cachy-update', 'arch-update', 'yay', 'paru', 'fwupdmgr', 'flatpak']) {
      expect(UPDATE_TOOLS_DETECT_SCRIPT).toContain(tool)
    }
    expect(UPDATE_TOOLS_DETECT_SCRIPT).toContain('command -v')
  })
})
