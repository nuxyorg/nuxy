// cspell:words güncelle nfwupdmgr Qdtq
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { GLANCE_TTL_MS, register } from '../backend.ts'
import manifest from '../manifest.json'
import { UPDATE_TOOLS_DETECT_SCRIPT, buildUpdateScript } from '../utils/terminal.ts'

const SEARCH_OUT = `extra/firefox 132.0-1 (65.2 MiB) (Installed)
    Fast, Private & Safe Web Browser
aur/firefox-nightly 134.0a1-1 (+12 0.50)
    Nightly build
`

function enoent(): Error {
  return Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
}

describe('packages backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any) => Promise<any>>
  let publicChannels: Set<string>

  beforeEach(() => {
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = (key: string) => key
    core.shell.spawn.mockReturnValue({ onData: () => {}, onClose: () => {}, kill: () => {} })
    register(core)
  })

  it('registers as a tool and an update provider', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'packages' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'packages' })
  })

  it('exposes exactly the manifest public channels (install/remove stay private)', () => {
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    for (const ch of ['install', 'remove', 'updateSelected'])
      expect(publicChannels.has(ch)).toBe(false)
  })

  it('search returns nothing for blank queries without spawning anything', async () => {
    expect(await handlers.search({ query: '   ' })).toEqual({ helper: null, packages: [] })
    expect(core.shell.exec).not.toHaveBeenCalled()
  })

  it('search uses yay when available and ranks results', async () => {
    core.shell.exec.mockResolvedValue({ stdout: SEARCH_OUT, stderr: '', code: 0 })
    const res = await handlers.search({ query: 'firefox' })
    expect(core.shell.exec).toHaveBeenCalledWith('yay', ['-Ss', '--', 'firefox'], {
      maxBuffer: expect.any(Number),
    })
    expect(res.helper).toBe('yay')
    expect(res.packages.map((p: any) => p.name)).toEqual(['firefox', 'firefox-nightly'])
    expect(res.packages[0].sources).toEqual([
      { repo: 'extra', version: '132.0-1', installed: true },
    ])
  })

  it('splits multi-word queries into separate search terms', async () => {
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 1 })
    await handlers.search({ query: ' web   browser ' })
    expect(core.shell.exec).toHaveBeenCalledWith('yay', ['-Ss', '--', 'web', 'browser'], {
      maxBuffer: expect.any(Number),
    })
  })

  describe('comma-separated package lists', () => {
    const OUT: Record<string, string> = {
      tesseract: `extra/tesseract 5.5.0-1 (4.0 MiB)
    An OCR program
extra/tesseract-data-tur 2:4.1.0-5 (tesseract-data)
    Tesseract OCR data (tur)
`,
      'tesseract-data-tur': `extra/tesseract-data-tur 2:4.1.0-5 (tesseract-data)
    Tesseract OCR data (tur)
`,
      'evolution-data-server': `extra/evolution-data-server 3.54.0-1
    Unified backend for programs that work with contacts, tasks, and calendar information
`,
      'python-gobject': `extra/python-gobject 3.50.0-1
    Python bindings for GLib/GObject/GIO/GTK
`,
    }

    beforeEach(() => {
      core.shell.exec.mockImplementation(async (_cmd: string, args: string[]) => {
        if (args[0] !== '-Ss') return { stdout: '', stderr: '', code: 1 }
        const key = args.slice(2).join(' ')
        const stdout = OUT[key] ?? ''
        return { stdout, stderr: '', code: stdout ? 0 : 1 }
      })
    })

    it('searches each comma group separately and lists every package', async () => {
      const res = await handlers.search({ query: 'evolution-data-server, python-gobject' })
      const searches = core.shell.exec.mock.calls.filter((c: any[]) => c[1][0] === '-Ss')
      expect(searches.map((c: any[]) => c[1])).toEqual([
        ['-Ss', '--', 'evolution-data-server'],
        ['-Ss', '--', 'python-gobject'],
      ])
      expect(res.packages.map((p: any) => p.name)).toEqual([
        'evolution-data-server',
        'python-gobject',
      ])
    })

    it("keeps each group's exact match and does not repeat a package", async () => {
      const res = await handlers.search({ query: 'tesseract, tesseract-data-tur' })
      expect(res.packages.map((p: any) => p.name)).toEqual(['tesseract', 'tesseract-data-tur'])
    })

    it('keeps space-separated words inside a group as an AND search', async () => {
      await handlers.search({ query: 'web browser, mpv' })
      const searches = core.shell.exec.mock.calls.filter((c: any[]) => c[1][0] === '-Ss')
      expect(searches.map((c: any[]) => c[1])).toEqual([
        ['-Ss', '--', 'web', 'browser'],
        ['-Ss', '--', 'mpv'],
      ])
    })

    it('ignores empty groups (trailing or doubled commas)', async () => {
      await handlers.search({ query: ' , python-gobject,, ' })
      const searches = core.shell.exec.mock.calls.filter((c: any[]) => c[1][0] === '-Ss')
      expect(searches.map((c: any[]) => c[1])).toEqual([['-Ss', '--', 'python-gobject']])
    })
  })

  it('falls back to paru, then pacman, when helpers are missing', async () => {
    core.shell.exec
      .mockRejectedValueOnce(enoent())
      .mockRejectedValueOnce(enoent())
      .mockResolvedValueOnce({ stdout: SEARCH_OUT, stderr: '', code: 0 })
    const res = await handlers.search({ query: 'firefox' })
    expect(core.shell.exec.mock.calls.map((c: any[]) => c[0])).toEqual(['yay', 'paru', 'pacman'])
    expect(res.helper).toBe('pacman')
  })

  it('remembers the detected helper', async () => {
    core.shell.exec
      .mockRejectedValueOnce(enoent())
      .mockResolvedValue({ stdout: '', stderr: '', code: 1 })
    await handlers.search({ query: 'a1' })
    await handlers.search({ query: 'a2' })
    expect(core.shell.exec.mock.calls.map((c: any[]) => c[0])).toEqual(['yay', 'paru', 'paru'])
  })

  it('respects the helper setting', async () => {
    core.settings.read.mockImplementation(async (k: string) => (k === 'helper' ? 'pacman' : null))
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 1 })
    await handlers.search({ query: 'vim' })
    expect(core.shell.exec.mock.calls[0][0]).toBe('pacman')
  })

  it('treats exit code 1 with no output as "no results"', async () => {
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 1 })
    expect((await handlers.search({ query: 'zzzz' })).packages).toEqual([])
  })

  it('throws when no package manager is available', async () => {
    core.shell.exec.mockRejectedValue(enoent())
    await expect(handlers.search({ query: 'vim' })).rejects.toThrow('error.noHelper')
  })

  it('install opens the auto-detected terminal running the helper', async () => {
    core.shell.exec.mockImplementation(async (cmd: string) =>
      cmd === 'sh'
        ? { stdout: 'alacritty\n', stderr: '', code: 0 }
        : { stdout: '', stderr: '', code: 1 }
    )
    await handlers.search({ query: 'vim' })
    await handlers.install({ name: 'firefox' })
    expect(core.shell.spawn).toHaveBeenCalledWith('alacritty', [
      '-e',
      'sh',
      '-c',
      expect.stringContaining('yay -S -- "$@"'),
      'sh',
      'terminal.install',
      'install.pressEnter',
      'firefox',
    ])
  })

  it('install uses the terminal setting when set', async () => {
    core.settings.read.mockImplementation(async (k: string) =>
      k === 'terminal' ? 'kitty' : k === 'helper' ? 'paru' : null
    )
    await handlers.install({ name: 'neovim' })
    const [cmd, args] = core.shell.spawn.mock.calls[0]
    expect(cmd).toBe('kitty')
    expect(args[0]).toBe('sh')
    expect(args[2]).toContain('paru -S')
  })

  it('install targets the selected repo when given', async () => {
    core.settings.read.mockImplementation(async (k: string) => (k === 'terminal' ? 'foot' : null))
    await handlers.install({ name: 'ripgrep', repo: 'cachyos-znver4' })
    const [, args] = core.shell.spawn.mock.calls[0]
    expect(args.at(-1)).toBe('cachyos-znver4/ripgrep')
  })

  it('install rejects invalid repo names', async () => {
    await expect(handlers.install({ name: 'vim', repo: '$(id)' })).rejects.toThrow(
      'error.invalidName'
    )
  })

  it('install rejects invalid package names', async () => {
    await expect(handlers.install({ name: 'x; reboot' })).rejects.toThrow('error.invalidName')
    expect(core.shell.spawn).not.toHaveBeenCalled()
  })

  it('install fails clearly when no terminal can be found', async () => {
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 1 })
    await expect(handlers.install({ name: 'vim' })).rejects.toThrow('error.noTerminal')
  })

  it('resolves which repo is installed with pacman -Q when several sources claim it', async () => {
    const out = `extra/mpv 1:0.41.0-7 (Installed)
    media player
cachyos-extra-znver4/mpv 1:0.41.0-7.1 (Installed)
    media player
`
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) =>
      cmd === 'pacman' && args[0] === '-Q'
        ? { stdout: 'mpv 1:0.41.0-7.1\n', stderr: '', code: 0 }
        : { stdout: out, stderr: '', code: 0 }
    )
    const res = await handlers.search({ query: 'mpv' })
    expect(core.shell.exec).toHaveBeenCalledWith('pacman', ['-Q', '--', 'mpv'])
    expect(res.packages[0].sources.map((s: any) => s.installed)).toEqual([false, true])
  })

  describe('info', () => {
    const INFO = `Repository      : extra
Name            : firefox
Version         : 132.0-1
URL             : https://www.mozilla.org/firefox/
`

    it('runs <helper> -Si on repo/name with the C locale and parses known fields', async () => {
      core.shell.exec.mockResolvedValue({ stdout: INFO, stderr: '', code: 0 })
      const res = await handlers.info({ name: 'firefox', repo: 'extra' })
      expect(core.shell.exec).toHaveBeenLastCalledWith(
        'env',
        ['LC_ALL=C', 'yay', '-Si', '--', 'extra/firefox'],
        { maxBuffer: expect.any(Number) }
      )
      expect(res).toEqual({
        fields: [
          { id: 'version', value: '132.0-1' },
          { id: 'url', value: 'https://www.mozilla.org/firefox/' },
        ],
      })
    })

    it('uses the configured helper', async () => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'helper' ? 'pacman' : null))
      core.shell.exec.mockResolvedValue({ stdout: INFO, stderr: '', code: 0 })
      await handlers.info({ name: 'firefox', repo: 'extra' })
      expect(core.shell.exec.mock.calls.at(-1)[1].slice(0, 3)).toEqual([
        'LC_ALL=C',
        'pacman',
        '-Si',
      ])
    })

    it('rejects invalid names', async () => {
      await expect(handlers.info({ name: '$(id)', repo: 'extra' })).rejects.toThrow(
        'error.invalidName'
      )
      expect(core.shell.exec).not.toHaveBeenCalled()
    })

    it('fails when the helper reports an error', async () => {
      core.shell.exec.mockResolvedValue({ stdout: '', stderr: 'error: package not found', code: 1 })
      await expect(handlers.info({ name: 'nope', repo: 'extra' })).rejects.toThrow(
        'package not found'
      )
    })
  })

  describe('install (multiple targets)', () => {
    beforeEach(() => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'terminal' ? 'foot' : null))
    })

    it('installs every target in one terminal', async () => {
      await handlers.install({
        targets: [{ name: 'mpv', repo: 'extra' }, { name: 'yay-bin' }],
      })
      const [, args] = core.shell.spawn.mock.calls[0]
      expect(args.slice(-4)).toEqual([
        'terminal.install',
        'install.pressEnter',
        'extra/mpv',
        'yay-bin',
      ])
    })

    it('rejects the whole batch if any target is invalid', async () => {
      await expect(
        handlers.install({ targets: [{ name: 'mpv' }, { name: '-Syu' }] })
      ).rejects.toThrow('error.invalidName')
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('rejects an empty batch', async () => {
      await expect(handlers.install({ targets: [] })).rejects.toThrow('error.invalidName')
    })
  })

  describe('installedStamp', () => {
    it('returns the pacman local DB mtime (cheap change check, no pacman -Qi)', async () => {
      core.shell.exec.mockResolvedValue({ stdout: '1795644082\n', stderr: '', code: 0 })
      expect(await handlers.installedStamp()).toBe('1795644082')
      expect(core.shell.exec).toHaveBeenCalledWith('stat', ['-c', '%Y', '/var/lib/pacman/local'])
    })

    it('returns null when stat fails', async () => {
      core.shell.exec.mockResolvedValue({ stdout: '', stderr: 'nope', code: 1 })
      expect(await handlers.installedStamp()).toBeNull()
    })
  })

  describe('remove', () => {
    beforeEach(() => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'terminal' ? 'foot' : null))
    })

    it('runs sudo pacman -Rs on the given names in a terminal', async () => {
      await handlers.remove({ names: ['mpv', 'old-lib'] })
      const [cmd, args] = core.shell.spawn.mock.calls[0]
      expect(cmd).toBe('foot')
      expect(args[2]).toContain('sudo pacman -Rs -- "$@"')
      expect(args.slice(-4)).toEqual(['terminal.remove', 'remove.pressEnter', 'mpv', 'old-lib'])
    })

    it('rejects invalid or empty name lists', async () => {
      await expect(handlers.remove({ names: [] })).rejects.toThrow('error.invalidName')
      await expect(handlers.remove({ names: ['ok', 'x; reboot'] })).rejects.toThrow(
        'error.invalidName'
      )
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })
  })

  describe('installed', () => {
    const QI = `Name            : mpv
Version         : 1:0.41.0-7.1
Description     : media player
Installed Size  : 7.50 MiB
Install Date    : Mon Nov  9 21:56:03 2026
Install Reason  : Explicitly installed

Name            : yay-bin
Version         : 12-1
Description     : AUR helper
Installed Size  : 9.00 MiB
Install Date    : Sun Nov  1 10:00:00 2026
Install Reason  : Explicitly installed

Name            : old-lib
Version         : 1-1
Description     : leftover
Installed Size  : 1.00 MiB
Install Date    : Sun Nov  1 10:00:00 2026
Install Reason  : Installed as a dependency for another package
`
    const SL = `extra mpv 1:0.41.0-7 [installed: 1:0.41.0-7.1]
cachyos-extra-znver4 mpv 1:0.41.0-7.1 [installed]
core old-lib 1-1 [installed]
`
    const GREP = `/usr/share/applications/mpv.desktop:Categories=AudioVideo;Player;
/usr/share/applications/orphan.desktop:Categories=Utility;
`
    const QO = `/usr/share/applications/mpv.desktop is owned by mpv 1:0.41.0-7.1
error: No package owns /usr/share/applications/orphan.desktop
`

    function mockLocal(): void {
      core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
        const a = [cmd, ...args].join(' ')
        if (a.startsWith('env LC_ALL=C pacman -Qi')) return { stdout: QI, stderr: '', code: 0 }
        if (a.startsWith('env LC_ALL=C pacman -Sl')) return { stdout: SL, stderr: '', code: 0 }
        if (a.startsWith('pacman -Qdtq')) return { stdout: 'old-lib\n', stderr: '', code: 0 }
        if (a.startsWith('sh -c')) return { stdout: GREP, stderr: '', code: 0 }
        if (a.startsWith('env LC_ALL=C pacman -Qo')) return { stdout: QO, stderr: '', code: 1 }
        throw new Error(`unexpected exec: ${a}`)
      })
    }

    it('combines -Qi, -Sl, -Qdt and .desktop categories', async () => {
      mockLocal()
      const { packages } = await handlers.installed()
      const byName = Object.fromEntries(packages.map((p: any) => [p.name, p]))
      expect(byName.mpv).toMatchObject({
        repo: 'cachyos-extra-znver4',
        foreign: false,
        explicit: true,
        orphan: false,
        categories: ['AudioVideo', 'Player'],
      })
      expect(byName['yay-bin']).toMatchObject({ repo: 'aur', foreign: true })
      expect(byName['old-lib']).toMatchObject({ repo: 'core', orphan: true, explicit: false })
      expect(core.shell.exec).toHaveBeenCalledWith(
        'env',
        [
          'LC_ALL=C',
          'pacman',
          '-Qo',
          '--',
          '/usr/share/applications/mpv.desktop',
          '/usr/share/applications/orphan.desktop',
        ],
        { maxBuffer: expect.any(Number) }
      )
    })

    it('still returns packages when category lookup fails', async () => {
      mockLocal()
      const base = core.shell.exec.getMockImplementation()
      core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
        if (cmd === 'sh') throw new Error('grep failed')
        return base(cmd, args)
      })
      const { packages } = await handlers.installed()
      expect(packages).toHaveLength(3)
      expect(packages.every((p: any) => p.categories.length === 0)).toBe(true)
    })
  })

  describe('updates', () => {
    it('merges checkupdates (repos) and yay -Qua (AUR)', async () => {
      core.shell.exec.mockImplementation(async (cmd: string) => {
        if (cmd === 'checkupdates') return { stdout: 'mpv 1 -> 2\n', stderr: '', code: 0 }
        if (cmd === 'yay') return { stdout: 'yay-bin 12 -> 13\n', stderr: '', code: 0 }
        throw new Error('unexpected')
      })
      expect(await handlers.updates()).toEqual({
        updates: {
          mpv: { current: '1', latest: '2' },
          'yay-bin': { current: '12', latest: '13' },
        },
      })
    })

    it('treats "no updates" exit codes and a missing AUR helper as empty', async () => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'helper' ? 'pacman' : null))
      core.shell.exec.mockImplementation(async (cmd: string) => {
        if (cmd === 'checkupdates') return { stdout: '', stderr: '', code: 2 }
        throw new Error('unexpected')
      })
      expect(await handlers.updates()).toEqual({ updates: {} })
    })

    it('fails when checkupdates is missing', async () => {
      core.shell.exec.mockRejectedValue(enoent())
      await expect(handlers.updates()).rejects.toThrow('error.noCheckupdates')
    })
  })

  describe('update provider (eval)', () => {
    /** `sh -c <detect>` reports `tools`; `sh -c <terminal detect>` finds alacritty. */
    function system(tools: string[], extra: (cmd: string, args: string[]) => any = () => null) {
      core.shell.exec.mockImplementation(async (cmd: string, args: string[] = []) => {
        const hit = extra(cmd, args)
        if (hit) return hit
        if (cmd === 'sh' && args[1] === UPDATE_TOOLS_DETECT_SCRIPT) {
          return { stdout: tools.map((t) => `${t}\n`).join(''), stderr: '', code: 0 }
        }
        if (cmd === 'sh') return { stdout: 'alacritty\n', stderr: '', code: 0 }
        return { stdout: '', stderr: '', code: 1 }
      })
    }

    it('returns nothing for unrelated text without probing anything', async () => {
      expect(await handlers.eval({ text: 'firefox' })).toEqual({ items: [] })
      expect(core.shell.exec).not.toHaveBeenCalled()
    })

    it('offers system, firmware and Flatpak updates for "güncelle"', async () => {
      system(['cachy-update', 'arch-update', 'yay', 'pacman', 'fwupdmgr', 'flatpak'])
      const { items } = await handlers.eval({ text: 'güncelle' })
      expect(items.map((i: any) => i.execute)).toEqual([
        { channel: 'update', payload: { kind: 'system' } },
        { channel: 'update', payload: { kind: 'firmware' } },
        { channel: 'update', payload: { kind: 'flatpak' } },
      ])
      expect(items.every((i: any) => i.id === 'com.nuxy.packages')).toBe(true)
      expect(items[0].title).toBe('provider.system.title')
    })

    it('names the tool that will run in the system subtitle', async () => {
      core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
        vars ? `${key}(${Object.values(vars).join(',')})` : key
      system(['cachy-update', 'arch-update', 'yay', 'pacman'])
      expect((await handlers.eval({ text: 'update' })).items[0].subtitle).toBe(
        'provider.system.archUpdate(cachy-update)'
      )
    })

    it('falls back to the AUR helper / pacman subtitle without arch-update', async () => {
      core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
        vars ? `${key}(${Object.values(vars).join(',')})` : key
      system(['paru', 'pacman'])
      expect((await handlers.eval({ text: 'update' })).items[0].subtitle).toBe(
        'provider.system.helper(paru -Syu)'
      )
    })

    it('leaves out firmware and Flatpak when their tools are missing', async () => {
      system(['yay', 'pacman'])
      const { items } = await handlers.eval({ text: 'upgrade' })
      expect(items.map((i: any) => i.execute.payload.kind)).toEqual(['system'])
      expect(await handlers.eval({ text: 'flatpak' })).toEqual({ items: [] })
    })

    it('probes the installed tools only once', async () => {
      system(['yay', 'flatpak'])
      await handlers.eval({ text: 'update' })
      await handlers.eval({ text: 'flatpak' })
      const probes = core.shell.exec.mock.calls.filter(
        (c: any[]) => c[1]?.[1] === UPDATE_TOOLS_DETECT_SCRIPT
      )
      expect(probes).toHaveLength(1)
    })
  })

  describe('update channel', () => {
    beforeEach(() => {
      core.shell.exec.mockImplementation(async (cmd: string, args: string[] = []) => {
        if (cmd === 'sh' && args[1] === UPDATE_TOOLS_DETECT_SCRIPT) {
          return { stdout: 'cachy-update\nyay\nfwupdmgr\n', stderr: '', code: 0 }
        }
        if (cmd === 'sh') return { stdout: 'alacritty\n', stderr: '', code: 0 }
        return { stdout: '', stderr: '', code: 1 }
      })
    })

    it('runs the system update script in a terminal with the prompt as $1', async () => {
      await handlers.update({ kind: 'system' })
      expect(core.shell.spawn).toHaveBeenCalledWith('alacritty', [
        '-e',
        'sh',
        '-c',
        buildUpdateScript('system'),
        'sh',
        'terminal.update.system',
        'update.pressEnter',
      ])
    })

    it('defaults to the system update', async () => {
      await handlers.update({})
      expect(core.shell.spawn.mock.calls[0][1][3]).toBe(buildUpdateScript('system'))
    })

    it('runs the firmware script', async () => {
      await handlers.update({ kind: 'firmware' })
      expect(core.shell.spawn.mock.calls[0][1][3]).toBe(buildUpdateScript('firmware'))
    })

    it('refuses Flatpak when flatpak is not installed', async () => {
      await expect(handlers.update({ kind: 'flatpak' })).rejects.toThrow('error.noFlatpak')
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('rejects unknown kinds', async () => {
      await expect(handlers.update({ kind: 'rm -rf' })).rejects.toThrow()
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })
  })

  describe('updateSelected (partial update)', () => {
    beforeEach(() => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'terminal' ? 'foot' : null))
    })

    it('reinstalls only the given targets with -S --needed', async () => {
      await handlers.updateSelected({
        targets: [{ name: 'mpv', repo: 'extra' }, { name: 'yay-bin' }],
      })
      const [cmd, args] = core.shell.spawn.mock.calls[0]
      expect(cmd).toBe('foot')
      expect(args[2]).toContain('yay -S --needed -- "$@"')
      expect(args.slice(4)).toEqual([
        'terminal.updateSelected',
        'update.pressEnter',
        'extra/mpv',
        'yay-bin',
      ])
    })

    it('rejects empty or invalid target lists', async () => {
      await expect(handlers.updateSelected({ targets: [] })).rejects.toThrow('error.invalidName')
      await expect(handlers.updateSelected({ targets: [{ name: '-x' }] })).rejects.toThrow()
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })
  })

  it('openUpdates asks the shell to open the tool on @updates', async () => {
    expect(await handlers.openUpdates({})).toEqual({
      toolId: 'com.nuxy.packages',
      query: '@updates',
    })
  })

  describe('glance', () => {
    let now: number
    let clock: { mockRestore: () => void }
    const STATE = 'mpv 1 -> 2\nyay-bin 12 -> 13\nffmpeg 1:7 -> 1:8\n'
    const stateReads = () =>
      core.shell.exec.mock.calls.filter((c: any[]) => String(c[1]?.[1]).includes('arch-update'))

    beforeEach(() => {
      now = 1_000_000
      clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
      core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
        vars ? `${key}(${Object.values(vars).join(',')})` : key
      core.shell.exec.mockImplementation(async (cmd: string, args: string[] = []) => {
        if (cmd === 'sh' && String(args[1]).includes('arch-update/last_updates_check')) {
          return { stdout: STATE, stderr: '', code: 0 }
        }
        if (cmd === 'checkupdates') return { stdout: 'mpv 1 -> 2\n', stderr: '', code: 0 }
        return { stdout: '', stderr: '', code: 2 }
      })
    })

    afterEach(() => {
      clock.mockRestore()
    })

    it('shows the cached update count from the arch-update state file', async () => {
      const { items } = await handlers.eval({ text: '', glance: true })
      expect(items).toEqual([
        expect.objectContaining({
          id: 'com.nuxy.packages',
          title: 'glance.updates(3)',
          glanceShort: '3',
          execute: { channel: 'openUpdates', payload: {} },
        }),
      ])
    })

    it('never runs checkupdates or an AUR query for the glance', async () => {
      await handlers.eval({ text: '', glance: true })
      const cmds = core.shell.exec.mock.calls.map((c: any[]) => c[0])
      expect(cmds).not.toContain('checkupdates')
      expect(cmds).not.toContain('yay')
    })

    it('recomputes at most once per hour', async () => {
      await handlers.eval({ text: '', glance: true })
      now += GLANCE_TTL_MS - 1
      await handlers.eval({ text: '', glance: true })
      expect(stateReads()).toHaveLength(1)
      now += 2
      await handlers.eval({ text: '', glance: true })
      expect(stateReads()).toHaveLength(2)
    })

    it('reuses the result of the last in-tool update check', async () => {
      await handlers.updates()
      const { items } = await handlers.eval({ text: '', glance: true })
      expect(items[0].title).toBe('glance.updates(1)')
      expect(stateReads()).toHaveLength(0)
    })

    it('is empty when there are no updates or no cached data', async () => {
      core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 1 })
      expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
    })

    it('forgets the cached count after an update was started', async () => {
      core.settings.read.mockImplementation(async (k: string) => (k === 'terminal' ? 'foot' : null))
      await handlers.eval({ text: '', glance: true })
      await handlers.update({ kind: 'system' })
      await handlers.eval({ text: '', glance: true })
      expect(stateReads()).toHaveLength(2)
    })
  })
})
