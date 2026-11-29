import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { windowKey } from '@nuxyorg/extension-sdk/testing'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      returnToShell: vi.fn(),
    },
    window: { hide: vi.fn() },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { computeMenuActions, flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import {
  AUTO_SYNC_INTERVAL_MS,
  DETAIL_DEBOUNCE_MS,
  PackagesController,
  SEARCH_DEBOUNCE_MS,
} from '../controller.ts'
import type { InstalledPackage, PackageGroup } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

const MPV: PackageGroup = {
  name: 'mpv',
  description: 'media player',
  installed: true,
  sources: [
    { repo: 'extra', version: '1:0.41.0-7', installed: false },
    { repo: 'cachyos-extra-znver4', version: '1:0.41.0-7.1', installed: true },
  ],
}
const MEMO: PackageGroup = {
  name: 'mpv-memo-git',
  description: 'recent files menu',
  installed: false,
  sources: [{ repo: 'aur', version: 'r39-1', installed: false }],
}

function local(name: string, overrides: Partial<InstalledPackage> = {}): InstalledPackage {
  return {
    name,
    version: '1',
    description: `${name} description`,
    repo: 'extra',
    foreign: false,
    explicit: true,
    orphan: false,
    installDate: 0,
    installedSize: 0,
    groups: [],
    categories: [],
    requiredBy: [],
    fields: [{ id: 'version', value: '1' }],
    ...overrides,
  }
}

const INSTALLED = [
  local('mpv', { installDate: 3, categories: ['AudioVideo'] }),
  local('yay-bin', { installDate: 2, repo: 'aur', foreign: true }),
  local('ffmpeg', { installDate: 1, explicit: false }),
  local('old-lib', { installDate: 0, explicit: false, orphan: true }),
]

let calls: Array<{ channel: string; payload: any }>
let impls: Record<string, (payload: any) => unknown>

function all(c: PackagesController): ShellAction[] {
  return flattenShellActions(c.getKeyActions())
}

function action(c: PackagesController, key: string, modifiers: string[] = []) {
  return all(c).find(
    (a) =>
      a.key === key &&
      (a.modifiers ?? []).join() === modifiers.join() &&
      (a.activeOn ? a.activeOn() : true)
  )
}

/** Simulates releasing `key`: calls the keyup listeners registered on window. */
async function release(key: string): Promise<void> {
  windowKey('keyup', key)
  await vi.advanceTimersByTimeAsync(0)
}

async function press(c: PackagesController, key: string, modifiers: string[] = []) {
  const a = action(c, key, modifiers)
  if (!a) throw new Error(`no active action for ${modifiers.join('+')}${key}`)
  await a.handler!()
}

function menu(c: PackagesController, id: string): ShellAction | undefined {
  const find = (list: ShellAction[]): ShellAction | undefined => {
    for (const a of list) {
      if (a.id === id) return a
      const hit = a.children && find(a.children)
      if (hit) return hit
    }
    return undefined
  }
  return find(c.getKeyActions().filter((a) => a.showInMenu))
}

describe('PackagesController', () => {
  let controller: PackagesController
  let stamp: string | null

  beforeEach(() => {
    vi.useFakeTimers()
    calls = []
    stamp = '100'
    ;(document as unknown as { hasFocus: () => boolean }).hasFocus = () => true
    impls = {
      installed: () => ({ packages: INSTALLED }),
      installedStamp: () => stamp,
      updates: () => ({ updates: { ffmpeg: { current: '1', latest: '2' } } }),
      search: () => ({ helper: 'yay', packages: [MPV, MEMO] }),
      info: (p) => ({ fields: [{ id: 'version', value: `v-${p.repo}` }] }),
      install: () => undefined,
      remove: () => undefined,
      update: () => undefined,
      updateSelected: () => undefined,
    }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      try {
        return { success: true, data: await impls[channel]?.(payload) }
      } catch (err) {
        return { success: false, error: (err as Error).message }
      }
    })
    ;(window as any).UI = { toast: vi.fn() }
    ;(window.addEventListener as unknown as ReturnType<typeof vi.fn>).mockClear?.()
    ;(window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>).mockClear()
    controller = new PackagesController(() => {})
    controller.connect()
  })

  afterEach(() => {
    controller.disconnect()
    vi.useRealTimers()
  })

  async function settle(): Promise<void> {
    await vi.advanceTimersByTimeAsync(Math.max(SEARCH_DEBOUNCE_MS, DETAIL_DEBOUNCE_MS))
  }

  async function query(q: string): Promise<void> {
    controller.setQuery(q)
    await settle()
  }

  const names = () => controller.rows.map((r) => r.name)
  const count = (channel: string) => calls.filter((c) => c.channel === channel).length

  it('→ enters an overflowing detail panel; ↑↓ scroll it, ←/Esc return, another row resets', async () => {
    await settle()
    controller.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    controller.setSelectedIndex(0)
    action(controller, 'ArrowRight')!.handler!()
    expect(controller.state.detailFocused).toBe(true)
    expect(action(controller, 'ArrowDown')!.id).toBe('packages-detail-scroll-pos')
    expect(action(controller, 'Escape')!.id).toBe('packages-detail-escape')
    action(controller, 'Escape')!.handler!()
    expect(controller.state.detailFocused).toBe(false)
    expect(action(controller, 'ArrowDown')!.id).toBe('packages-navigate-pos')
    action(controller, 'ArrowRight')!.handler!()
    controller.setSelectedIndex(1)
    expect(controller.state.detailFocused).toBe(false)
  })

  describe('installed packages (local mode)', () => {
    it('shows explicitly installed packages, newest first, when the query is empty', async () => {
      await settle()
      expect(names()).toEqual(['mpv', 'yay-bin'])
      expect(controller.mode).toBe('local')
    })

    it('loads installed packages once and filters locally', async () => {
      await settle()
      await query('@installed')
      await query('@deps')
      expect(names()).toEqual(['ffmpeg', 'old-lib'])
      await query('@aur')
      expect(names()).toEqual(['yay-bin'])
      await query('@category:AudioVideo')
      expect(names()).toEqual(['mpv'])
      expect(count('installed')).toBe(1)
      expect(count('search')).toBe(0)
    })

    it('filters installed packages by short text instead of searching repos', async () => {
      await query('y')
      expect(names()).toEqual(['yay-bin'])
      expect(count('search')).toBe(0)
    })

    it('checks for updates only when @updates is used, once', async () => {
      await settle()
      expect(count('updates')).toBe(0)
      await query('@updates')
      expect(names()).toEqual(['ffmpeg'])
      expect(controller.rows[0].update).toEqual({ current: '1', latest: '2' })
      await query('@updates ff')
      expect(count('updates')).toBe(1)
    })

    it('shows details from the installed data without a remote lookup', async () => {
      await press(controller, 'ArrowDown')
      await settle()
      expect(controller.detailFor(controller.selected!)).toEqual({
        loading: false,
        fields: [{ id: 'version', value: '1' }],
        error: null,
      })
      expect(count('info')).toBe(0)
    })

    it('refresh reloads installed packages and updates', async () => {
      await query('@updates')
      await menu(controller, 'packages-refresh')!.handler!()
      await settle()
      expect(count('installed')).toBe(2)
      expect(count('updates')).toBe(2)
    })
  })

  describe('auto-sync while Packages is open', () => {
    it('checks the cheap DB stamp on focus and skips pacman -Qi when nothing changed', async () => {
      await settle()
      window.dispatchEvent(new Event('focus'))
      await settle()
      expect(count('installedStamp')).toBeGreaterThanOrEqual(2)
      expect(count('installed')).toBe(1)
    })

    it('reloads installed packages in place when the stamp changed', async () => {
      await settle()
      impls.installed = () => ({ packages: INSTALLED.filter((p) => p.name !== 'mpv') })
      stamp = '200'
      const states: Array<unknown> = []
      const off = controller.store.subscribe(() => states.push(controller.state.installed))
      window.dispatchEvent(new Event('focus'))
      await settle()
      off()
      expect(count('installed')).toBe(2)
      expect(names()).toEqual(['yay-bin'])
      expect(states).not.toContain(null)
    })

    it('also rechecks updates after a change when they were loaded', async () => {
      await query('@updates')
      expect(count('updates')).toBe(1)
      stamp = '200'
      window.dispatchEvent(new Event('focus'))
      await settle()
      expect(count('updates')).toBe(2)
    })

    it('polls the stamp periodically only while the window has focus', async () => {
      await settle()
      const before = count('installedStamp')
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS)
      expect(count('installedStamp')).toBe(before + 1)
      ;(document as unknown as { hasFocus: () => boolean }).hasFocus = () => false
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS)
      expect(count('installedStamp')).toBe(before + 1)
    })

    it('stops after disconnect', async () => {
      await settle()
      controller.disconnect()
      const before = count('installedStamp')
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS * 2)
      expect(count('installedStamp')).toBe(before)
    })
  })

  describe('repository search (remote mode)', () => {
    it('searches repos for plain text of two or more characters (debounced)', async () => {
      controller.setQuery('mp')
      controller.setQuery('mpv')
      await settle()
      expect(calls.filter((c) => c.channel === 'search').map((c) => c.payload)).toEqual([
        { query: 'mpv' },
      ])
      expect(controller.mode).toBe('remote')
      expect(names()).toEqual(['mpv', 'mpv-memo-git'])
    })

    it('searches only the free text and applies @repo / @sort client-side', async () => {
      await query('@repo:aur @sort:name mpv')
      expect(calls.find((c) => c.channel === 'search')?.payload).toEqual({ query: 'mpv' })
      expect(names()).toEqual(['mpv-memo-git'])
    })

    it('loads remote details for the preferred source', async () => {
      await query('mpv')
      await settle()
      await press(controller, 'ArrowDown')
      await settle()
      expect(calls).toContainEqual({
        channel: 'info',
        payload: { name: 'mpv', repo: 'cachyos-extra-znver4' },
      })
    })

    it('ignores stale search responses', async () => {
      let resolveOld!: (v: unknown) => void
      impls.search = (p) =>
        p.query === 'old'
          ? new Promise((r) => (resolveOld = r))
          : { helper: 'yay', packages: [MEMO] }
      await query('old')
      await query('new')
      resolveOld({ helper: 'yay', packages: [MPV] })
      await vi.advanceTimersByTimeAsync(0)
      expect(names()).toEqual(['mpv-memo-git'])
    })
  })

  describe('install', () => {
    it('Enter from the omnibar takes the first result and moves focus to it', async () => {
      await query('mpv')
      expect(controller.selected).toBeNull()
      await press(controller, 'Enter')
      expect(controller.state.selectedIndex).toBe(0)
      expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
      expect(controller.state.picker).not.toBeNull() // mpv has several sources
    })

    it('installs a single-source package directly on Enter', async () => {
      await query('mpv')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({
        channel: 'install',
        payload: { targets: [{ name: 'mpv-memo-git', repo: 'aur' }] },
      })
      expect(window.core!.shell!.returnToShell).toHaveBeenCalled()
    })

    it('asks for the source when there are several, then installs the chosen one', async () => {
      await query('mpv')
      expect(action(controller, 'Enter')!.label).toBe(enLocale.actions.chooseSource)
      await press(controller, 'Enter')
      expect(controller.state.picker).toEqual({ index: 1 })
      await press(controller, 'ArrowUp')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({
        channel: 'install',
        payload: { targets: [{ name: 'mpv', repo: 'extra' }] },
      })
    })

    it('Escape closes the picker without installing', async () => {
      await query('mpv')
      await press(controller, 'Enter')
      await press(controller, 'Escape')
      expect(controller.state.picker).toBeNull()
      expect(count('install')).toBe(0)
    })

    it('reinstalls an installed (local) package from its repo; foreign ones by name', async () => {
      await query('@aur')
      await press(controller, 'ArrowDown')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({
        channel: 'install',
        payload: { targets: [{ name: 'yay-bin' }] },
      })
    })
  })

  describe('multi-select', () => {
    it('Space and Ctrl+A only act once the list has focus (typing keeps them)', async () => {
      await query('@installed')
      expect(action(controller, ' ')).toBeUndefined()
      expect(action(controller, 'a', ['ctrl'])).toBeUndefined()
      await press(controller, 'ArrowDown')
      expect(action(controller, ' ')).toBeDefined()
      controller.setQuery('@installed f')
      expect(action(controller, ' ')).toBeUndefined()
    })

    it('Space toggles the current row and moves on', async () => {
      await query('@installed')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      await press(controller, ' ')
      expect(controller.state.checked).toEqual(['yay-bin'])
      expect(controller.state.selectedIndex).toBe(2)
      await press(controller, 'ArrowUp')
      await press(controller, ' ')
      expect(controller.state.checked).toEqual([])
    })

    it('Ctrl+A selects every visible row, again clears', async () => {
      await query('@installed')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      expect(controller.state.checked).toEqual(['mpv', 'yay-bin', 'ffmpeg', 'old-lib'])
      await press(controller, 'a', ['ctrl'])
      expect(controller.state.checked).toEqual([])
    })

    it('Escape clears the selection', async () => {
      await query('@installed')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      await press(controller, 'Escape')
      expect(controller.state.checked).toEqual([])
      expect(action(controller, 'Escape')).toBeUndefined()
    })

    it('Enter installs all checked packages in one go (preferred sources, no picker)', async () => {
      await query('mpv')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      expect(action(controller, 'Enter')!.label).toBe('Install 2 packages')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({
        channel: 'install',
        payload: {
          targets: [
            { name: 'mpv', repo: 'cachyos-extra-znver4' },
            { name: 'mpv-memo-git', repo: 'aur' },
          ],
        },
      })
    })
  })

  describe('remove', () => {
    it('list focus rule: typing selects nothing; Remove needs a selected row', async () => {
      await query('mpv')
      expect(controller.state.selectedIndex).toBe(-1)
      const ids = computeMenuActions(controller.getKeyActions()).map((a) => a.id)
      expect(ids).not.toContain('packages-remove')
      expect(ids).toContain('packages-select-all')
      expect(action(controller, 'Delete')).toBeUndefined()
    })

    it('Space / Delete act on rows only after ArrowDown moves into the list', async () => {
      await query('') // installed packages, nothing typed
      expect(action(controller, ' ')).toBeUndefined()
      expect(action(controller, 'Delete')).toBeUndefined()
      await press(controller, 'ArrowDown')
      expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
      expect(action(controller, ' ')).toBeDefined()
      expect(action(controller, 'Delete')).toBeDefined()
      await query('@updates') // typing returns focus to the omnibar
      expect(controller.state.selectedIndex).toBe(-1)
      expect(action(controller, ' ')).toBeUndefined()
    })

    it('is a hold-Delete action, only on installed packages with list focus', async () => {
      await query('mpv')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      expect(action(controller, 'Delete')).toBeUndefined() // mpv-memo-git is not installed
      await press(controller, 'ArrowUp')
      const del = action(controller, 'Delete')!
      expect(del.trigger).toBe('hold')
      expect(del.label).not.toMatch(/hold/i)
      expect(del.holdCancelToast).toBeUndefined()
    })

    it('waits for Delete to be released before opening the terminal', async () => {
      // Otherwise the held key's auto-repeat lands in sudo's password prompt.
      await query('@installed')
      await press(controller, 'ArrowDown')
      windowKey('keydown', 'Delete')
      await press(controller, 'Delete')
      expect(count('remove')).toBe(0)
      await release('Delete')
      expect(count('remove')).toBe(1)
    })

    it('removes the current installed package', async () => {
      await query('@installed')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      await press(controller, 'Delete')
      await release('Delete')
      expect(calls).toContainEqual({ channel: 'remove', payload: { names: ['yay-bin'] } })
      expect(window.core!.shell!.returnToShell).toHaveBeenCalled()
    })

    it('removes every checked installed package, skipping uninstalled ones', async () => {
      await query('mpv')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      expect(action(controller, 'Delete')!.label).toBe('Remove 1 package')
      await press(controller, 'Delete')
      await release('Delete')
      expect(calls).toContainEqual({ channel: 'remove', payload: { names: ['mpv'] } })
    })

    it('removes orphans in bulk via @orphans + Ctrl+A', async () => {
      await query('@orphans')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      await press(controller, 'Delete')
      await release('Delete')
      expect(calls).toContainEqual({ channel: 'remove', payload: { names: ['old-lib'] } })
    })
  })

  describe('Ctrl+K filter menu', () => {
    const lastSet = () =>
      (window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]

    it('offers set filters that toggle tokens in the omnibar', async () => {
      await query('mpv')
      await menu(controller, 'packages-filter-aur')!.handler!()
      expect(lastSet()).toEqual({ type: 'set', value: '@aur mpv' })
    })

    it('marks active filters', async () => {
      await query('@aur')
      expect(menu(controller, 'packages-filter-aur')!.checked).toBe(true)
      expect(menu(controller, 'packages-filter-deps')!.checked).toBe(false)
    })

    it('lists categories, groups and repos from installed packages', async () => {
      await settle()
      expect(menu(controller, 'packages-category-AudioVideo')!.label).toContain('AudioVideo')
      await menu(controller, 'packages-category-AudioVideo')!.handler!()
      expect(lastSet()).toEqual({ type: 'set', value: '@category:AudioVideo' })
      expect(menu(controller, 'packages-repo-aur')).toBeDefined()
    })

    it('offers sort options and clearing all filters', async () => {
      await query('@aur @sort:size x')
      await menu(controller, 'packages-sort-name')!.handler!()
      expect(lastSet()).toEqual({ type: 'set', value: '@aur @sort:name x' })
      await menu(controller, 'packages-clear-filters')!.handler!()
      expect(lastSet()).toEqual({ type: 'set', value: 'x' })
    })
  })

  describe('system update', () => {
    beforeEach(() => {
      impls.updates = () => ({
        updates: {
          ffmpeg: { current: '1', latest: '2' },
          'yay-bin': { current: '12', latest: '13' },
        },
      })
    })

    it('the @updates header counts updates', async () => {
      await query('@updates')
      expect(controller.updatesView).toBe(true)
      expect(controller.summary).toBe('2 updates')
    })

    it('Ctrl+U in @updates runs "Update all" and shows it in the status bar', async () => {
      await query('@updates')
      const updateAll = action(controller, 'u', ['ctrl'])
      expect(updateAll).toBeDefined()
      expect(updateAll!.label).toBe('Update all')
      expect(updateAll!.hint).toEqual(['⌃', 'U'])
      await press(controller, 'u', ['ctrl'])
      expect(calls).toContainEqual({ channel: 'update', payload: { kind: 'system' } })
      expect(window.core!.shell!.returnToShell).toHaveBeenCalled()
    })

    it('Ctrl+U is inactive outside @updates and while the update warning is open', async () => {
      await query('mpv')
      expect(action(controller, 'u', ['ctrl'])).toBeUndefined()
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, ' ')
      await press(controller, 'Enter')
      expect(controller.state.updateWarning).not.toBeNull()
      expect(action(controller, 'u', ['ctrl'])).toBeUndefined()
    })

    it('Ctrl+K offers system, firmware and Flatpak updates everywhere', async () => {
      await query('mpv')
      await menu(controller, 'packages-update-system')!.handler!()
      expect(calls).toContainEqual({ channel: 'update', payload: { kind: 'system' } })
      await menu(controller, 'packages-update-firmware')!.handler!()
      expect(calls).toContainEqual({ channel: 'update', payload: { kind: 'firmware' } })
      await menu(controller, 'packages-update-flatpak')!.handler!()
      expect(calls).toContainEqual({ channel: 'update', payload: { kind: 'flatpak' } })
    })

    it('shows the backend error (e.g. no flatpak) as a toast', async () => {
      impls.update = () => {
        throw new Error('flatpak missing')
      }
      await controller.runUpdate('flatpak')
      expect((window as any).UI.toast).toHaveBeenCalledWith('flatpak missing', { type: 'error' })
    })

    it('Enter on selected updates warns first instead of a partial upgrade', async () => {
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      await press(controller, ' ')
      expect(controller.state.checked).toEqual(['ffmpeg'])
      expect(action(controller, 'Enter')!.label).toBe('Update 1 selected…')
      await press(controller, 'Enter')
      expect(count('updateSelected')).toBe(0)
      expect(count('update')).toBe(0)
      expect(controller.state.updateWarning).toEqual({ index: 0 })
      // Defaults to the safe full upgrade.
      expect(action(controller, 'Enter')!.label).toBe('Update all')
    })

    it('Enter on the default choice runs the full system update', async () => {
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      await press(controller, 'Enter')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({ channel: 'update', payload: { kind: 'system' } })
      expect(count('updateSelected')).toBe(0)
      expect(controller.state.updateWarning).toBeNull()
    })

    it('↓ then Enter updates only the selected packages', async () => {
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, 'a', ['ctrl'])
      await press(controller, 'Enter')
      await press(controller, 'ArrowDown')
      expect(action(controller, 'Enter')!.label).toBe('Update only 2 selected')
      await press(controller, 'Enter')
      expect(calls).toContainEqual({
        channel: 'updateSelected',
        payload: { targets: [{ name: 'yay-bin' }, { name: 'ffmpeg', repo: 'extra' }] },
      })
      expect(count('update')).toBe(0)
      expect(controller.state.checked).toEqual([])
    })

    it('the warning also guards Enter on a single update row', async () => {
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, 'Enter')
      expect(controller.state.updateWarning).toEqual({ index: 0 })
      expect(controller.partialTargets.map((r) => r.name)).toEqual([controller.rows[0].name])
    })

    it('Escape closes the warning without updating; Space/Delete are off meanwhile', async () => {
      await query('@updates')
      await press(controller, 'ArrowDown')
      await press(controller, 'ArrowDown')
      await press(controller, ' ')
      await press(controller, 'Enter')
      expect(action(controller, ' ')).toBeUndefined()
      expect(action(controller, 'Delete')).toBeUndefined()
      await press(controller, 'Escape')
      expect(controller.state.updateWarning).toBeNull()
      expect(controller.state.checked).toEqual(['ffmpeg'])
      expect(count('update') + count('updateSelected')).toBe(0)
    })

    it('outside @updates Enter still installs directly', async () => {
      await query('@installed')
      await press(controller, 'ArrowDown')
      await press(controller, 'Enter')
      expect(controller.state.updateWarning).toBeNull()
      expect(count('install')).toBe(1)
    })
  })
})
