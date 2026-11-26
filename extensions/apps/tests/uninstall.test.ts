import { describe, it, expect } from 'vitest'
import {
  isValidFlatpakId,
  isValidPackageName,
  parsePacmanOwner,
  planUninstall,
  buildPacmanRemoveScript,
  buildFlatpakUninstallScript,
} from '../utils/uninstall.ts'
import { NUXY_LOGO } from '../../shared/terminal.ts'
import type { DesktopApp } from '../types.ts'

function app(partial: Partial<DesktopApp> & Pick<DesktopApp, 'id' | 'source'>): DesktopApp {
  return {
    name: partial.id,
    genericName: null,
    categories: [],
    icon: null,
    desktopPath: `/usr/share/applications/${partial.id}.desktop`,
    flatpakId: null,
    ...partial,
  }
}

describe('isValidPackageName', () => {
  it('accepts pacman-like names and rejects injection', () => {
    expect(isValidPackageName('firefox')).toBe(true)
    expect(isValidPackageName('lib32-gcc-libs')).toBe(true)
    expect(isValidPackageName('foo; rm -rf')).toBe(false)
    expect(isValidPackageName('-Syu')).toBe(false)
  })
})

describe('isValidFlatpakId', () => {
  it('accepts reverse-DNS ids', () => {
    expect(isValidFlatpakId('org.signal.Signal')).toBe(true)
    expect(isValidFlatpakId('com.spotify.Client')).toBe(true)
    expect(isValidFlatpakId('bad id')).toBe(false)
    expect(isValidFlatpakId('firefox')).toBe(false)
  })
})

describe('parsePacmanOwner', () => {
  it('parses pacman -Qo output', () => {
    const out = '/usr/share/applications/mpv.desktop is owned by mpv 1:0.37.0-1\n'
    expect(parsePacmanOwner(out, '/usr/share/applications/mpv.desktop')).toBe('mpv')
  })

  it('returns null when not owned', () => {
    expect(parsePacmanOwner('error: No package owns …', '/x.desktop')).toBeNull()
  })
})

describe('planUninstall', () => {
  it('plans Flatpak uninstall from source / X-Flatpak', () => {
    const flat = app({
      id: 'org.signal.Signal',
      source: 'flatpak',
      flatpakId: 'org.signal.Signal',
      desktopPath: '/var/lib/flatpak/exports/share/applications/org.signal.Signal.desktop',
    })
    expect(planUninstall(flat, null)).toEqual({
      kind: 'flatpak',
      target: 'org.signal.Signal',
    })
  })

  it('plans pacman uninstall when owner is known', () => {
    const sys = app({ id: 'mpv', source: 'system' })
    expect(planUninstall(sys, 'mpv')).toEqual({ kind: 'pacman', target: 'mpv' })
  })

  it('rejects snap and missing owner', () => {
    expect(planUninstall(app({ id: 'code_code', source: 'snap' }), null)).toEqual({
      error: 'snap',
    })
    expect(planUninstall(app({ id: 'mine', source: 'user' }), null)).toEqual({
      error: 'noOwner',
    })
  })
})

describe('uninstall scripts', () => {
  it('builds pacman -Rs and flatpak uninstall wrappers', () => {
    expect(buildPacmanRemoveScript()).toContain('sudo pacman -Rs -- "$@"')
    expect(buildFlatpakUninstallScript()).toContain('flatpak uninstall -- "$@"')
  })

  it('show the Nuxy logo and title before running (shared terminal script)', () => {
    expect(buildPacmanRemoveScript()).toContain(NUXY_LOGO)
    expect(buildFlatpakUninstallScript()).toMatch(/^title=\$1; prompt=\$2; shift 2; /)
  })
})
