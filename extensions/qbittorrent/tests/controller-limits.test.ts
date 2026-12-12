import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      setShellResetPaused: vi.fn(),
    },
    window: {
      setBlurSuppressed: vi.fn(),
      setBlurSuppressedSync: vi.fn().mockResolvedValue({ suppressed: true }),
      clearBlurSuppressed: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import type { TorrentItem } from '../types.ts'
import { QbittorrentController } from '../controller.ts'
import { RATE_PRESETS } from '../utils/rate-limit.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const K = 1024

function makeTorrent(overrides: Partial<TorrentItem> = {}): TorrentItem {
  return {
    hash: 'abc123',
    name: 'Ubuntu ISO',
    size: 4_000_000_000,
    progress: 0.5,
    dlspeed: 1024,
    upspeed: 0,
    eta: 3600,
    state: 'downloading',
    category: '',
    tags: '',
    savePath: '/downloads',
    magnetUri: 'magnet:?xt=urn:btih:abc123',
    dlLimit: 0,
    upLimit: 0,
    ...overrides,
  }
}

type Call = { channel: string; payload?: unknown }

function mockInvoke(impl: (channel: string, payload?: unknown) => unknown): Call[] {
  const calls: Call[] = []
  const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
  ipcInvoke.mockImplementation(async (_extId: string, channel: string, payload?: unknown) => {
    if (channel === 'getExtensionTranslations') {
      return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
    }
    calls.push({ channel, payload })
    try {
      return { success: true, data: await impl(channel, payload) }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })
  return calls
}

describe('QbittorrentController speed limits', () => {
  let getter: (() => ShellAction[]) | null = null
  let omnibar: ReturnType<typeof vi.fn>
  let calls: Call[]
  let controller: QbittorrentController

  function actions(): ShellAction[] {
    return flattenShellActions(getter!())
  }

  function action(id: string): ShellAction | undefined {
    return actions().find((a) => a.id === id)
  }

  function press(key: string, modifiers: string[] = []): void {
    const match = actions().find(
      (a) =>
        a.key === key && (a.modifiers ?? []).join() === modifiers.join() && (a.activeOn?.() ?? true)
    )
    expect(match, `no active action for ${modifiers.join('+')}${key}`).toBeDefined()
    match!.handler?.()
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    ;(window.core!.ipc!.invoke as ReturnType<typeof vi.fn>).mockReset()
    omnibar = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    omnibar.mockReset()
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
    calls = mockInvoke((channel) => {
      if (channel === 'list') return [makeTorrent({ dlLimit: 500 * K })]
      if (channel === 'getGlobalLimits') return { dl: 0, up: 100 * K, altMode: false }
      return undefined
    })
    controller = new QbittorrentController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()
  })

  afterEach(() => {
    controller.disconnect()
    vi.useRealTimers()
  })

  describe('opening', () => {
    it('L opens the editor for the selected torrent with its current limits', () => {
      controller.setSelectedIndex(0)
      press('l')

      expect(controller.state.limitEditor).toMatchObject({
        target: { kind: 'torrent', hash: 'abc123', name: 'Ubuntu ISO' },
        field: 0,
        dl: 500 * K,
        up: 0,
      })
      expect(controller.isLimitEditor).toBe(true)
      // The omnibar takes the typed value.
      expect(omnibar).toHaveBeenCalledWith('clear')
      expect(omnibar).toHaveBeenCalledWith('show')
    })

    it('L is not active while the omnibar has focus (no row selected)', () => {
      const l = actions().find((a) => a.id === 'qbit-set-limit')
      expect(l?.activeOn?.()).toBe(false)
    })

    it('Ctrl+L opens the global editor with the global limits', async () => {
      press('l', ['ctrl'])
      await vi.runOnlyPendingTimersAsync()

      expect(calls.some((c) => c.channel === 'getGlobalLimits')).toBe(true)
      expect(controller.state.limitEditor).toMatchObject({
        target: { kind: 'global' },
        dl: 0,
        up: 100 * K,
        altMode: false,
      })
    })

    it('Ctrl+L shows the error when the global limits cannot be read', async () => {
      mockInvoke((channel) => {
        if (channel === 'getGlobalLimits') throw new Error('boom')
        return channel === 'list' ? [makeTorrent()] : undefined
      })
      await controller.openGlobalLimits()

      expect(controller.state.limitEditor).toBeNull()
      expect(controller.state.actionError).toContain('boom')
    })

    it('only editor actions are bound while the editor is open', () => {
      controller.setSelectedIndex(0)
      press('l')
      const ids = actions().map((a) => a.id)
      expect(ids).not.toContain('qbit-remove')
      expect(ids).not.toContain('qbit-toggle-pause')
      expect(ids).toContain('qbit-limit-save')
      expect(ids).toContain('qbit-limit-cancel')
    })

    it('the cancel action declares a breadcrumb', () => {
      controller.setSelectedIndex(0)
      press('l')
      expect(action('qbit-limit-cancel')?.breadcrumb).toBeDefined()
    })
  })

  describe('editing', () => {
    beforeEach(() => {
      controller.setSelectedIndex(0)
      press('l')
      omnibar.mockClear()
    })

    it('↓ / ↑ switch between download and upload and clear the omnibar', () => {
      press('ArrowDown')
      expect(controller.state.limitEditor?.field).toBe(1)
      expect(omnibar).toHaveBeenCalledWith('clear')
      press('ArrowUp')
      expect(controller.state.limitEditor?.field).toBe(0)
    })

    it('→ / ← step the focused field through the presets', () => {
      press('ArrowRight')
      expect(controller.state.limitEditor?.dl).toBe(1024 * K)
      press('ArrowLeft')
      press('ArrowLeft')
      expect(controller.state.limitEditor?.dl).toBe(250 * K)
      expect(controller.state.limitEditor?.up).toBe(0)
    })

    it('typing a value sets the focused field', () => {
      press('ArrowDown')
      controller.setQuery('2m')
      expect(controller.state.limitEditor?.up).toBe(2 * 1024 * K)
      expect(controller.state.limitEditor?.inputError).toBe(false)
      // Typing never filters the torrent list.
      expect(controller.filteredTorrents).toHaveLength(1)
    })

    it('an unreadable value marks an error and disables save', () => {
      controller.setQuery('abc')
      expect(controller.state.limitEditor?.inputError).toBe(true)
      expect(controller.state.limitEditor?.dl).toBe(500 * K)
      expect(action('qbit-limit-save')?.activeOn?.()).toBe(false)
      controller.setQuery('')
      expect(controller.state.limitEditor?.inputError).toBe(false)
    })

    it('a magnet typed in the editor does not switch to add mode', () => {
      controller.setQuery('magnet:?xt=urn:btih:def456')
      expect(controller.isChoicePanel).toBe(false)
      expect(controller.isLimitEditor).toBe(true)
    })

    it('Space opens the preset list; ↓ moves and Enter picks a preset', () => {
      press(' ')
      expect(controller.state.limitEditor?.presetOpen).toBe(true)
      const start = controller.state.limitEditor!.presetIndex
      expect(RATE_PRESETS[start]).toBe(500 * K)

      press('ArrowDown')
      press('Enter')

      expect(controller.state.limitEditor?.presetOpen).toBe(false)
      expect(controller.state.limitEditor?.dl).toBe(RATE_PRESETS[start + 1])
      // Picking a preset does not save.
      expect(calls.some((c) => c.channel === 'setTorrentLimits')).toBe(false)
    })

    it('Space is free for typing once the omnibar holds text', () => {
      controller.setQuery('500')
      expect(action('qbit-limit-presets')?.activeOn?.()).toBe(false)
    })

    it('Esc closes the preset list first, then the editor', () => {
      press(' ')
      press('Escape')
      expect(controller.state.limitEditor?.presetOpen).toBe(false)
      expect(controller.isLimitEditor).toBe(true)
      press('Escape')
      expect(controller.state.limitEditor).toBeNull()
    })
  })

  describe('saving', () => {
    it('Enter sends only the changed direction for the torrent and closes', async () => {
      controller.setSelectedIndex(0)
      press('l')
      press('ArrowDown')
      controller.setQuery('100k')
      press('Enter')
      await vi.runOnlyPendingTimersAsync()

      expect(calls).toContainEqual({
        channel: 'setTorrentLimits',
        payload: { hash: 'abc123', up: 100 * K },
      })
      expect(controller.state.limitEditor).toBeNull()
      // Focus goes back to the list row it came from.
      expect(omnibar).toHaveBeenCalledWith('hide')
      expect(controller.state.selectedIndex).toBe(0)
    })

    it('Enter with nothing changed closes without a call', async () => {
      controller.setSelectedIndex(0)
      press('l')
      press('Enter')
      await vi.runOnlyPendingTimersAsync()

      expect(calls.some((c) => c.channel === 'setTorrentLimits')).toBe(false)
      expect(controller.state.limitEditor).toBeNull()
    })

    it('Enter saves the global limits', async () => {
      await controller.openGlobalLimits()
      controller.setQuery('0')
      press('ArrowDown')
      controller.setQuery('1m')
      press('Enter')
      await vi.advanceTimersByTimeAsync(0)

      expect(calls).toContainEqual({ channel: 'setGlobalLimits', payload: { up: 1024 * K } })
      expect(controller.state.limitEditor).toBeNull()
      expect(controller.state.limitNotice).toBe('limit.savedGlobal')
      // The notice goes away on its own.
      await vi.advanceTimersByTimeAsync(3000)
      expect(controller.state.limitNotice).toBeNull()
    })

    it('a failed save keeps the editor open with the error', async () => {
      mockInvoke((channel) => {
        if (channel === 'setTorrentLimits') throw new Error('HTTP 500')
        return channel === 'list' ? [makeTorrent()] : undefined
      })
      controller.setSelectedIndex(0)
      press('l')
      controller.setQuery('1m')
      press('Enter')
      await vi.runOnlyPendingTimersAsync()

      expect(controller.state.limitEditor?.error).toContain('HTTP 500')
      expect(controller.state.limitEditor?.saving).toBe(false)
    })

    it('Esc discards the changes', async () => {
      controller.setSelectedIndex(0)
      press('l')
      controller.setQuery('1m')
      press('Escape')
      await vi.runOnlyPendingTimersAsync()

      expect(calls.some((c) => c.channel === 'setTorrentLimits')).toBe(false)
      expect(controller.state.limitEditor).toBeNull()
      expect(omnibar).toHaveBeenCalledWith('clear')
    })
  })
})
