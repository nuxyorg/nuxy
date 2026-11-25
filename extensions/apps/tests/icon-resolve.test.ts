import { describe, it, expect, vi } from 'vitest'
import {
  iconCandidates,
  mimeForIconPath,
  resolveIconPath,
  bytesToDataUrl,
  parseGsettingsTheme,
  parseInherits,
  themeOrder,
  resolveThemeOrder,
} from '../utils/icon-resolve.ts'

describe('parseGsettingsTheme', () => {
  it('unwraps the quoted theme id', () => {
    expect(parseGsettingsTheme("'monochi'\n")).toBe('monochi')
    expect(parseGsettingsTheme('"Papirus-Dark"')).toBe('Papirus-Dark')
    expect(parseGsettingsTheme('')).toBeNull()
  })
})

describe('parseInherits / themeOrder', () => {
  it('reads Inherits= and puts the active theme first', () => {
    const inherits = parseInherits(`[Icon Theme]\nName=monochi\nInherits=monoc,Adwaita,hicolor\n`)
    expect(inherits).toEqual(['monoc', 'Adwaita', 'hicolor'])
    expect(themeOrder('monochi', inherits)[0]).toBe('monochi')
    expect(themeOrder('monochi', inherits).slice(0, 3)).toEqual(['monochi', 'monoc', 'Adwaita'])
  })
})

describe('iconCandidates', () => {
  it('returns absolute paths as-is', () => {
    expect(iconCandidates('/usr/share/pixmaps/foo.png', '/home/user')).toEqual([
      '/usr/share/pixmaps/foo.png',
    ])
  })

  it('prefers the active theme and monoc-style apps/scalable paths', () => {
    const paths = iconCandidates('Alacritty', '/home/user', {
      themes: ['monochi', 'monoc', 'hicolor'],
    })
    expect(paths[0]).toContain('/monochi/')
    expect(paths.some((p) => p.endsWith('/monoc/apps/scalable/Alacritty.svg'))).toBe(true)
    expect(paths.some((p) => p.endsWith('/hicolor/48x48/apps/Alacritty.png'))).toBe(true)
    // pixmaps come after theme paths
    const pix = paths.indexOf('/usr/share/pixmaps/Alacritty.svg')
    const monoc = paths.findIndex((p) => p.endsWith('/monoc/apps/scalable/Alacritty.svg'))
    expect(monoc).toBeGreaterThanOrEqual(0)
    expect(pix).toBeGreaterThan(monoc)
  })

  it('also tries a lowercase name variant', () => {
    const paths = iconCandidates('Alacritty', '/home/user', { themes: ['monoc'] })
    expect(paths.some((p) => p.endsWith('/monoc/apps/scalable/alacritty.svg'))).toBe(true)
  })

  it('strips a trailing extension from the icon name', () => {
    const paths = iconCandidates('vlc.png', '/home/user', { themes: ['hicolor'] })
    expect(paths.some((p) => p.includes('/apps/vlc.png'))).toBe(true)
    expect(paths.every((p) => !p.includes('/apps/vlc.png.png'))).toBe(true)
  })

  it('rejects empty or unsafe names', () => {
    expect(iconCandidates('', '/home/user')).toEqual([])
    expect(iconCandidates('../etc/passwd', '/home/user')).toEqual([])
    expect(iconCandidates('foo/bar', '/home/user')).toEqual([])
  })
})

describe('mimeForIconPath', () => {
  it('maps common image extensions', () => {
    expect(mimeForIconPath('/a/b.svg')).toBe('image/svg+xml')
    expect(mimeForIconPath('/a/b.PNG')).toBe('image/png')
    expect(mimeForIconPath('/a/b.webp')).toBe('image/webp')
    expect(mimeForIconPath('/a/b.xpm')).toBeNull()
  })
})

describe('resolveIconPath', () => {
  it('hits monoc before pixmaps when themes prefer monoc', async () => {
    const monocPath = '/home/user/.icons/monoc/apps/scalable/Alacritty.svg'
    const pixPath = '/usr/share/pixmaps/Alacritty.svg'
    const fs = {
      fileExists: vi.fn(async (path: string) => path === monocPath || path === pixPath),
    }
    const path = await resolveIconPath(fs, 'Alacritty', '/home/user', [
      'monochi',
      'monoc',
      'hicolor',
    ])
    expect(path).toBe(monocPath)
  })

  it('returns null when nothing exists', async () => {
    const fs = { fileExists: vi.fn().mockResolvedValue(false) }
    expect(await resolveIconPath(fs, 'missing-app', '/home/user')).toBeNull()
  })
})

describe('resolveThemeOrder', () => {
  it('loads Inherits from the active theme index.theme', async () => {
    const indexPath = '/home/user/.icons/monochi/index.theme'
    const fs = {
      fileExists: vi.fn(async (p: string) => p === indexPath),
      readFile: vi.fn(async () => '[Icon Theme]\nInherits=monoc,Adwaita,hicolor\n'),
    }
    const order = await resolveThemeOrder(fs, '/home/user', "'monochi'")
    expect(order.slice(0, 3)).toEqual(['monochi', 'monoc', 'Adwaita'])
  })
})

describe('bytesToDataUrl', () => {
  it('encodes bytes as a data URL', () => {
    const url = bytesToDataUrl(new Uint8Array([1, 2, 3]), 'image/png')
    expect(url).toBe('data:image/png;base64,AQID')
  })
})
