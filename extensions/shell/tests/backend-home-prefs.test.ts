/* cspell:ignore prefs unhides */
import { describe, it, expect, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'

function createCore(files: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  const { core, handlers } = createMockCore({
    storage: {
      read: vi.fn(async (name: string) => files[name] ?? null),
      write: vi.fn().mockResolvedValue(undefined),
    },
    settings: {
      read: vi.fn(async (key: string) => (key in settings ? settings[key] : null)),
      write: vi.fn().mockResolvedValue(undefined),
    },
  })
  return { core, handlers }
}

describe('shell backend home prefs', () => {
  it('returns defaults when nothing is stored', async () => {
    const { core, handlers } = createCore()
    register(core)
    expect(await handlers.getHomePrefs(undefined)).toEqual({
      pinned: [],
      hidden: [],
      showHidden: false,
      homeGlance: true,
      homeAutoWidth: true,
      glanceHidden: [],
      glanceOrder: [],
    })
  })

  it('loads stored pinned/hidden and the shell settings', async () => {
    const { core, handlers } = createCore(
      { 'home-prefs.json': { pinned: ['a', 'b'], hidden: ['c'] } },
      {
        showHiddenTools: true,
        homeGlance: false,
        homeAutoWidth: false,
        glanceHidden: ['com.nuxy.weather', 7, ''],
        glanceOrder: ['com.nuxy.world-clock', 'com.nuxy.weather'],
      }
    )
    register(core)
    expect(await handlers.getHomePrefs(undefined)).toEqual({
      pinned: ['a', 'b'],
      hidden: ['c'],
      showHidden: true,
      homeGlance: false,
      homeAutoWidth: false,
      // Glance sources turned off in Settings (non-string entries dropped).
      glanceHidden: ['com.nuxy.weather'],
      glanceOrder: ['com.nuxy.world-clock', 'com.nuxy.weather'],
    })
  })

  it('sanitizes corrupt stored prefs', async () => {
    const { core, handlers } = createCore({ 'home-prefs.json': { pinned: 'x', hidden: [1, 'd'] } })
    register(core)
    const res = (await handlers.getHomePrefs(undefined)) as { pinned: string[]; hidden: string[] }
    expect(res.pinned).toEqual([])
    expect(res.hidden).toEqual(['d'])
  })

  it('setHomePrefs persists sanitized lists next to recents', async () => {
    const { core, handlers } = createCore()
    register(core)
    const res = await handlers.setHomePrefs({ pinned: ['a', 'a', 'b'], hidden: ['c', 5] })
    expect(res).toEqual({ pinned: ['a', 'b'], hidden: ['c'] })
    expect(core.storage.write).toHaveBeenCalledWith('home-prefs.json', {
      pinned: ['a', 'b'],
      hidden: ['c'],
    })
    const prefs = (await handlers.getHomePrefs(undefined)) as { pinned: string[] }
    expect(prefs.pinned).toEqual(['a', 'b'])
  })

  it('setHomePrefs survives a storage write error', async () => {
    const { core, handlers } = createCore()
    ;(core.storage.write as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('disk full'))
    register(core)
    expect(await handlers.setHomePrefs({ pinned: ['a'], hidden: [] })).toEqual({
      pinned: ['a'],
      hidden: [],
    })
  })
})
