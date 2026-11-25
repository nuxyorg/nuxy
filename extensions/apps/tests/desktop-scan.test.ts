import { describe, it, expect, vi } from 'vitest'
import { applicationDirs, detectSource, mergeById, scanDesktopApps } from '../utils/desktop-scan.ts'
import type { DesktopApp } from '../types.ts'

describe('applicationDirs', () => {
  it('lists XDG application directories for a home path', () => {
    const dirs = applicationDirs('/home/user')
    expect(dirs[0]).toBe('/home/user/.local/share/applications')
    expect(dirs).toContain('/usr/share/applications')
    expect(dirs).toContain('/var/lib/flatpak/exports/share/applications')
    expect(dirs).toContain('/home/user/.local/share/flatpak/exports/share/applications')
    expect(dirs).toContain('/var/lib/snapd/desktop/applications')
  })
})

describe('detectSource', () => {
  it('classifies paths', () => {
    expect(detectSource('/usr/share/applications/a.desktop', '/home/u')).toBe('system')
    expect(detectSource('/home/u/.local/share/applications/a.desktop', '/home/u')).toBe('user')
    expect(detectSource('/var/lib/flatpak/exports/share/applications/a.desktop', '/home/u')).toBe(
      'flatpak'
    )
    expect(detectSource('/var/lib/snapd/desktop/applications/a_a.desktop', '/home/u')).toBe('snap')
  })
})

describe('mergeById', () => {
  it('keeps the first occurrence (higher priority)', () => {
    const a: DesktopApp = {
      id: 'mpv',
      name: 'User MPV',
      genericName: null,
      categories: [],
      icon: null,
      desktopPath: '/home/u/.local/share/applications/mpv.desktop',
      source: 'user',
      flatpakId: null,
    }
    const b: DesktopApp = { ...a, name: 'System MPV', source: 'system' }
    expect(mergeById([a, b]).map((x) => x.name)).toEqual(['User MPV'])
  })
})

describe('scanDesktopApps', () => {
  it('reads *.desktop files from dirs and parses them', async () => {
    const fs = {
      readDir: vi.fn(async (dir: string) => {
        if (dir === '/usr/share/applications') {
          return [
            { name: 'firefox.desktop', isDir: false },
            { name: 'readme.txt', isDir: false },
            { name: 'skip', isDir: true },
          ]
        }
        return []
      }),
      readMany: vi.fn(async (paths: string[]) =>
        paths.map((path) => ({
          path,
          content: path.endsWith('firefox.desktop')
            ? '[Desktop Entry]\nType=Application\nName=Firefox\nExec=firefox\nCategories=Network;\n'
            : null,
        }))
      ),
    }

    const apps = await scanDesktopApps(fs, {
      dirs: ['/usr/share/applications', '/missing'],
      home: '/home/u',
      locale: 'en',
    })
    expect(apps).toHaveLength(1)
    expect(apps[0].id).toBe('firefox')
    expect(fs.readMany).toHaveBeenCalled()
  })

  it('skips dirs that fail to read', async () => {
    const fs = {
      readDir: vi.fn(async () => {
        throw new Error('ENOENT')
      }),
      readMany: vi.fn(),
    }
    const apps = await scanDesktopApps(fs, {
      dirs: ['/nope'],
      home: '/home/u',
      locale: 'en',
    })
    expect(apps).toEqual([])
    expect(fs.readMany).not.toHaveBeenCalled()
  })
})
