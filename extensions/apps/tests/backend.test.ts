import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import type { CatalogCache, DesktopApp, StoredApps } from '../types.ts'

const FIREFOX_DESKTOP = `[Desktop Entry]
Type=Application
Name=Firefox
Exec=firefox
Categories=Network;WebBrowser;
Icon=firefox
`

function makeApp(partial: Partial<DesktopApp> & Pick<DesktopApp, 'id' | 'name'>): DesktopApp {
  return {
    genericName: null,
    categories: ['Network'],
    icon: null,
    desktopPath: `/usr/share/applications/${partial.id}.desktop`,
    source: 'system',
    flatpakId: null,
    ...partial,
  }
}

function mockFsWithFirefox() {
  return {
    homedir: vi.fn().mockReturnValue('/home/user'),
    readDir: vi.fn(async (dir: string) => {
      if (dir === '/usr/share/applications') {
        return [{ name: 'firefox.desktop', isDir: false }]
      }
      return []
    }),
    readMany: vi.fn(async (paths: string[]) =>
      paths.map((path) => ({
        path,
        content: path.endsWith('firefox.desktop') ? FIREFOX_DESKTOP : null,
      }))
    ),
  }
}

describe('apps backend', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers as a tool', () => {
    const { core } = createMockCore({ fs: mockFsWithFirefox() })
    register(core)
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'apps' })
  })

  it('list scans desktop files and returns annotated apps', async () => {
    const { core, handlers } = createMockCore({ fs: mockFsWithFirefox() })
    register(core)
    const result = (await handlers.list({})) as {
      apps: Array<{ id: string; name: string; favorite: boolean }>
      categories: string[]
    }
    expect(result.apps).toHaveLength(1)
    expect(result.apps[0]).toMatchObject({ id: 'firefox', name: 'Firefox', favorite: false })
    expect(result.categories).toContain('Network')
  })

  it('list serves the cached catalog regardless of age and refresh rescans', async () => {
    const cached: CatalogCache = {
      scannedAt: 0,
      apps: [makeApp({ id: 'cached', name: 'Cached App', categories: ['Utility'] })],
    }
    const storage = new Map<string, unknown>([['catalog.json', cached]])
    const fs = mockFsWithFirefox()
    const { core, handlers } = createMockCore({
      fs,
      storage: {
        read: vi.fn(async (file: string) => storage.get(file) ?? null),
        write: vi.fn(async (file: string, data: unknown) => {
          storage.set(file, data)
        }),
      },
    })
    register(core)

    const fromCache = (await handlers.list({})) as { apps: Array<{ id: string }> }
    expect(fromCache.apps.map((a) => a.id)).toEqual(['cached'])
    expect(fs.readDir).not.toHaveBeenCalled()

    const refreshed = (await handlers.refresh()) as { apps: Array<{ id: string }> }
    expect(refreshed.apps.map((a) => a.id)).toEqual(['firefox'])
    expect(fs.readDir).toHaveBeenCalled()
  })

  describe('icon cache across rescans', () => {
    const pngPath = '/usr/share/icons/hicolor/48x48/apps/firefox.png'

    function setup() {
      const storage = new Map<string, unknown>()
      const fs = {
        ...mockFsWithFirefox(),
        fileExists: vi.fn(async (path: string) => path === pngPath),
        readFileBinary: vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
        readFile: vi.fn().mockResolvedValue(''),
      }
      const write = vi.fn(async (file: string, data: unknown) => {
        storage.set(file, data)
      })
      const { core, handlers } = createMockCore({
        fs,
        shell: {
          exec: vi.fn().mockResolvedValue({ stdout: "'hicolor'\n", code: 0 }),
          spawn: vi.fn(),
          open: vi.fn(),
        },
        storage: { read: vi.fn(async (file: string) => storage.get(file) ?? null), write },
      })
      register(core)
      return { fs, handlers, write }
    }

    it('soft refresh keeps resolved icons of unchanged apps', async () => {
      const { fs, handlers } = setup()
      await handlers.list({})
      await handlers.getIcons({ ids: ['firefox'] })
      expect(fs.readFileBinary).toHaveBeenCalledTimes(1)

      await handlers.refresh({ soft: true })
      await handlers.getIcons({ ids: ['firefox'] })
      expect(fs.readFileBinary).toHaveBeenCalledTimes(1)
    })

    it('manual refresh re-resolves icons', async () => {
      const { fs, handlers } = setup()
      await handlers.list({})
      await handlers.getIcons({ ids: ['firefox'] })

      await handlers.refresh({})
      await handlers.getIcons({ ids: ['firefox'] })
      expect(fs.readFileBinary).toHaveBeenCalledTimes(2)
    })

    it('soft refresh does not rewrite an unchanged catalog', async () => {
      const { handlers, write } = setup()
      await handlers.list({})
      const catalogWrites = () => write.mock.calls.filter((c) => c[0] === 'catalog.json').length
      expect(catalogWrites()).toBe(1)

      await handlers.refresh({ soft: true })
      expect(catalogWrites()).toBe(1)
    })
  })

  it('launch uses gtk-launch then records recent', async () => {
    const stored: StoredApps = { favorites: [], recents: [] }
    const storage = new Map<string, unknown>([
      [
        'catalog.json',
        {
          scannedAt: Date.now(),
          apps: [makeApp({ id: 'firefox', name: 'Firefox' })],
        } satisfies CatalogCache,
      ],
      ['state.json', stored],
    ])
    const exec = vi.fn().mockResolvedValue({ stdout: '', code: 0 })
    const { core, handlers } = createMockCore({
      fs: mockFsWithFirefox(),
      shell: { exec, spawn: vi.fn(), open: vi.fn() },
      storage: {
        read: vi.fn(async (file: string) => storage.get(file) ?? null),
        write: vi.fn(async (file: string, data: unknown) => {
          storage.set(file, data)
        }),
      },
      settings: { read: vi.fn().mockResolvedValue(20) },
    })
    register(core)
    await handlers.launch({ id: 'firefox' })
    expect(exec).toHaveBeenCalledWith('gtk-launch', ['firefox'])
    const written = storage.get('state.json') as StoredApps
    expect(written.recents[0]?.id).toBe('firefox')
  })

  it('toggleFavorite flips favorite state', async () => {
    const storage = new Map<string, unknown>([['state.json', { favorites: [], recents: [] }]])
    const { core, handlers } = createMockCore({
      fs: mockFsWithFirefox(),
      storage: {
        read: vi.fn(async (file: string) => storage.get(file) ?? null),
        write: vi.fn(async (file: string, data: unknown) => {
          storage.set(file, data)
        }),
      },
    })
    register(core)
    const after = (await handlers.toggleFavorite({ id: 'firefox' })) as StoredApps
    expect(after.favorites).toEqual(['firefox'])
    const again = (await handlers.toggleFavorite({ id: 'firefox' })) as StoredApps
    expect(again.favorites).toEqual([])
  })

  it('uninstall runs pacman -Rs in a terminal for owned system apps', async () => {
    const catalog: CatalogCache = {
      scannedAt: Date.now(),
      apps: [makeApp({ id: 'mpv', name: 'mpv' })],
    }
    const spawnHandle = { onData: vi.fn(), onClose: vi.fn(), kill: vi.fn() }
    const spawn = vi.fn().mockReturnValue(spawnHandle)
    const exec = vi.fn(async (cmd: string, args: string[]) => {
      if (cmd === 'pacman' && args[0] === '-Qo') {
        return {
          stdout: '/usr/share/applications/mpv.desktop is owned by mpv 1:0.37.0-1\n',
          code: 0,
        }
      }
      if (cmd === 'sh' && args[0] === '-c') {
        return { stdout: 'alacritty\n', code: 0 }
      }
      return { stdout: '', code: 0 }
    })
    const { core, handlers } = createMockCore({
      fs: mockFsWithFirefox(),
      shell: { exec, spawn, open: vi.fn() },
      storage: {
        read: vi.fn(async (file: string) => (file === 'catalog.json' ? catalog : null)),
        write: vi.fn(),
      },
      settings: { read: vi.fn().mockResolvedValue('auto') },
    })
    register(core)
    await handlers.uninstall({ id: 'mpv' })
    expect(spawn).toHaveBeenCalled()
    const [, spawnArgs] = spawn.mock.calls[0] as [string, string[]]
    expect(spawnArgs.join(' ')).toContain('sudo pacman -Rs')
    expect(spawnArgs.slice(-3)).toEqual(['uninstall.terminalTitle', 'uninstall.pressEnter', 'mpv'])
  })

  it('uninstall rejects snap apps', async () => {
    const catalog: CatalogCache = {
      scannedAt: Date.now(),
      apps: [
        makeApp({
          id: 'code_code',
          name: 'Code',
          source: 'snap',
          desktopPath: '/var/lib/snapd/desktop/applications/code_code.desktop',
        }),
      ],
    }
    const { core, handlers } = createMockCore({
      fs: mockFsWithFirefox(),
      storage: {
        read: vi.fn(async (file: string) => (file === 'catalog.json' ? catalog : null)),
        write: vi.fn(),
      },
    })
    register(core)
    await expect(handlers.uninstall({ id: 'code_code' })).rejects.toThrow(/snap/i)
  })

  it('does not expose uninstall as public IPC', () => {
    const { core, publicChannels, handlers } = createMockCore({ fs: mockFsWithFirefox() })
    register(core)
    expect(handlers.uninstall).toBeTypeOf('function')
    expect(publicChannels.has('uninstall')).toBe(false)
  })

  it('getIcons resolves freedesktop icon files to data URLs', async () => {
    const catalog: CatalogCache = {
      scannedAt: Date.now(),
      apps: [makeApp({ id: 'firefox', name: 'Firefox', icon: 'firefox' })],
    }
    const pngPath = '/usr/share/icons/hicolor/48x48/apps/firefox.png'
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const { core, handlers } = createMockCore({
      fs: {
        ...mockFsWithFirefox(),
        fileExists: vi.fn(async (path: string) => path === pngPath),
        readFileBinary: vi.fn(async () => bytes),
        readFile: vi.fn().mockResolvedValue(''),
      },
      shell: {
        exec: vi.fn().mockResolvedValue({ stdout: "'hicolor'\n", code: 0 }),
        spawn: vi.fn(),
        open: vi.fn(),
      },
      storage: {
        read: vi.fn(async (file: string) => (file === 'catalog.json' ? catalog : null)),
        write: vi.fn(),
      },
    })
    register(core)
    const icons = (await handlers.getIcons({ ids: ['firefox', 'missing'] })) as Record<
      string,
      string
    >
    expect(icons.firefox).toMatch(/^data:image\/png;base64,/)
    expect(icons.missing).toBeUndefined()
  })

  it('getIcons prefers the active theme (monochi → monoc) over pixmaps', async () => {
    const catalog: CatalogCache = {
      scannedAt: Date.now(),
      apps: [makeApp({ id: 'Alacritty', name: 'Alacritty', icon: 'Alacritty' })],
    }
    const monocPath = '/home/user/.icons/monoc/apps/scalable/Alacritty.svg'
    const pixPath = '/usr/share/pixmaps/Alacritty.svg'
    const indexPath = '/home/user/.icons/monochi/index.theme'
    const bytes = new TextEncoder().encode('<svg/>')
    const { core, handlers } = createMockCore({
      fs: {
        ...mockFsWithFirefox(),
        fileExists: vi.fn(async (path: string) => [monocPath, pixPath, indexPath].includes(path)),
        readFile: vi.fn(async (path: string) =>
          path === indexPath ? '[Icon Theme]\nInherits=monoc,Adwaita,hicolor\n' : ''
        ),
        readFileBinary: vi.fn(async (path: string) => {
          if (path === monocPath) return bytes
          throw new Error('wrong file')
        }),
      },
      shell: {
        exec: vi.fn().mockResolvedValue({ stdout: "'monochi'\n", code: 0 }),
        spawn: vi.fn(),
        open: vi.fn(),
      },
      storage: {
        read: vi.fn(async (file: string) => (file === 'catalog.json' ? catalog : null)),
        write: vi.fn(),
      },
    })
    register(core)
    const icons = (await handlers.getIcons({ ids: ['Alacritty'] })) as Record<string, string>
    expect(icons.Alacritty).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(core.fs.readFileBinary).toHaveBeenCalledWith(monocPath)
  })
})
