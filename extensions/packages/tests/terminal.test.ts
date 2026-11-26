import { describe, it, expect } from 'vitest'
import {
  buildInstallScript,
  buildPartialUpdateScript,
  buildRemoveScript,
  buildUpdateScript,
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

  it('takes the title as $1, the "press Enter" prompt as $2 and waits before closing', () => {
    const script = buildInstallScript('yay')
    expect(script).toMatch(/^title=\$1; prompt=\$2; shift 2; /)
    expect(script).toContain('printf \'%s\' "$prompt"')
    expect(script).toContain('read')
  })
})

describe('buildRemoveScript', () => {
  it('removes with pacman -Rs (also unneeded dependencies), never -Rdd', () => {
    const script = buildRemoveScript()
    expect(script).toContain('sudo pacman -Rs -- "$@"')
    expect(script).not.toContain('dd')
    expect(script).toMatch(/^title=\$1; prompt=\$2; shift 2; /)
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

  it.each(UPDATE_KINDS)('%s: takes the title and prompt, no other arguments, and waits', (kind) => {
    const script = buildUpdateScript(kind)
    expect(script).toMatch(/^title=\$1; prompt=\$2; /)
    expect(script).not.toContain('"$@"')
    expect(script).toContain('printf \'%s\' "$prompt"')
    expect(script).toContain('read -r _')
  })
})

describe('buildPartialUpdateScript', () => {
  it('reinstalls only the given targets with --needed (positional, never interpolated)', () => {
    expect(buildPartialUpdateScript('yay')).toContain('yay -S --needed -- "$@"')
    expect(buildPartialUpdateScript('paru')).toContain('paru -S --needed -- "$@"')
    expect(buildPartialUpdateScript('pacman')).toContain('sudo pacman -S --needed -- "$@"')
    expect(buildPartialUpdateScript('yay')).toMatch(/^title=\$1; prompt=\$2; shift 2; /)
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
