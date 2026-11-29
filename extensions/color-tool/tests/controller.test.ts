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
    },
    window: { hide: vi.fn() },
    deeplink: { dispatch: vi.fn(async () => ({ ok: true })) },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { ColorToolController } from '../controller.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'
import { contrastRatio } from '../utils/contrast.ts'
import { parseColor } from '../utils/parse.ts'
import enLocale from '../locales/en.json'
import type { PickResult } from '../types.ts'
import { t } from './helpers.ts'

const enTranslations = flattenTranslations(enLocale)
const SHA = 'b'.repeat(40)
const PATH = `/home/user/.cache/nuxy/attachments/${SHA}.png`

let calls: Array<{ channel: string; payload: unknown }>
let c: ColorToolController
let clipboard: ReturnType<typeof vi.fn>
let omnibar: ReturnType<typeof vi.fn>
let dispatch: ReturnType<typeof vi.fn>
let hide: ReturnType<typeof vi.fn>
let pickResult: PickResult
let favourites: string[]

const settle = () => vi.advanceTimersByTimeAsync(0)
const all = (): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (id: string) => {
  const a = all().find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const isActive = (id: string) => action(id).activeOn?.() ?? true
const press = async (id: string) => {
  expect(isActive(id)).toBe(true)
  action(id).handler?.()
  await settle()
}
const select = (key: string) => {
  const i = c.rows.findIndex((r) => r.key === key)
  if (i < 0) throw new Error(`no row ${key}`)
  c.select(i)
}
const typeQuery = async (q: string) => {
  c.setQuery(q)
  await settle()
}
const lastOmnibarValue = () => (omnibar.mock.calls.at(-1)?.[0] as { value: string }).value

describe('ColorToolController', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    favourites = []
    pickResult = { status: 'ok', hex: '#00ff00', method: 'portal' }
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    omnibar = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    omnibar.mockClear()
    dispatch = (window.core as any).deeplink.dispatch
    dispatch.mockClear()
    hide = (window.core as any).window.hide
    hide.mockClear()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      const data: Record<string, unknown> = {
        settings: { ...DEFAULT_SETTINGS, tailwindVersion: '3' },
        colors: { recents: ['#123456'], favourites },
        addRecent: null,
        toggleFavourite: { favourite: true },
        pick: pickResult,
        palette: {
          status: 'ok',
          colors: [
            { hex: '#ff8800', share: 0.6 },
            { hex: '#ffffff', share: 0.4 },
          ],
        },
      }
      return { success: true, data: data[channel] }
    })
    c = new ColorToolController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads settings and stored colors; the empty query lists recents', () => {
    expect(calls.map((x) => x.channel)).toEqual(['settings', 'colors'])
    expect(c.rows.map((r) => r.key)).toEqual(['recent:#123456'])
  })

  it('README example 2: select the fix row, Enter copies the passing color', async () => {
    await typeQuery('#9ca3af on #ffffff')
    select('fix:pair:aa')
    await press('color-tool-copy')
    const copied = clipboard.mock.calls[0][0] as string
    expect(contrastRatio(parseColor(copied)!, parseColor('#fff')!)).toBeGreaterThanOrEqual(4.5)
    expect(calls.find((x) => x.channel === 'addRecent')?.payload).toEqual({ hex: '#9ca3af' })
  })

  it('⇧Enter makes a fix the current color, keeping the background of a pair', async () => {
    await typeQuery('#9ca3af on #ffffff')
    select('fix:pair:aa')
    const fixed = c.selected!.value
    await press('color-tool-use')
    expect(lastOmnibarValue()).toBe(`${fixed} on #ffffff`)
    await typeQuery('#7c3aed')
    select('shade:50')
    await press('color-tool-use')
    expect(lastOmnibarValue()).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('⇧Enter is offered only on color rows', async () => {
    await typeQuery('#7c3aed')
    select('format:oklch')
    expect(isActive('color-tool-use')).toBe(false)
    select('export:css')
    expect(isActive('color-tool-use')).toBe(false)
  })

  it('list focus rule: typing selects nothing; Enter copies the first row', async () => {
    await typeQuery('#7c3aed')
    expect(c.selected).toBeNull()
    expect(c.target).toBe(c.rows[0])
    expect(isActive('color-tool-copy')).toBe(true)
  })

  it('Tab jumps to the first row of the next section, ⇧Tab back', async () => {
    await typeQuery('#7c3aed')
    expect(isActive('color-tool-next-section')).toBe(false) // Tab stays with the omnibar
    c.select(0) // ↓ into the list
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    await press('color-tool-next-section')
    expect(c.selected!.section).toBe('names')
    await press('color-tool-next-section')
    expect(c.selected!.section).toBe('contrast')
    await press('color-tool-prev-section')
    expect(c.selected!.section).toBe('names')
  })

  it('Ctrl+X swaps a pair; Ctrl+⇧+G copies its gradient; neither for one color', async () => {
    await typeQuery('#7c3aed')
    expect(isActive('color-tool-swap')).toBe(false)
    expect(isActive('color-tool-gradient')).toBe(false)
    await typeQuery('#222 on oklch(0.9 0.05 80)')
    await press('color-tool-swap')
    expect(lastOmnibarValue()).toBe('oklch(0.9 0.05 80) on #222')
    await press('color-tool-gradient')
    expect(clipboard).toHaveBeenLastCalledWith(
      expect.stringMatching(/^linear-gradient\(in oklch, #222222, #/)
    )
  })

  it('Ctrl+S toggles the current color as a favourite', async () => {
    await typeQuery('#FF8800')
    await press('color-tool-favourite')
    expect(calls.find((x) => x.channel === 'toggleFavourite')?.payload).toEqual({ hex: '#ff8800' })
    expect(c.state.favourites).toEqual(['#ff8800'])
  })

  it('Ctrl+P hides Nuxy, picks, and comes back with the color through a deeplink', async () => {
    await press('color-tool-pick')
    await settle()
    expect(hide).toHaveBeenCalled()
    expect(calls.some((x) => x.channel === 'pick')).toBe(true)
    expect(dispatch).toHaveBeenCalledWith('nuxy://com.nuxy.color-tool/00ff00')
  })

  it('Ctrl+P keeps asking while the pick is pending, then comes back with the color', async () => {
    const answers: PickResult[] = [
      { status: 'pending' },
      { status: 'pending' },
      { status: 'ok', hex: '#0000ff', method: 'portal' },
    ]
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const base = ipcInvoke.getMockImplementation()!
    ipcInvoke.mockImplementation(async (ext: string, channel: string, payload: any) => {
      if (channel !== 'pick') return base(ext, channel, payload)
      calls.push({ channel, payload })
      return { success: true, data: answers.shift() }
    })
    await press('color-tool-pick')
    await settle()
    const picks = calls.filter((x) => x.channel === 'pick').map((x) => x.payload)
    expect(picks).toEqual([{}, { poll: true }, { poll: true }])
    expect(dispatch).toHaveBeenCalledWith('nuxy://com.nuxy.color-tool/0000ff')
  })

  it('Ctrl+P with no picker installed comes back and says what is required', async () => {
    pickResult = { status: 'missing', missing: [{ program: 'gjs', pkg: 'gjs' }] }
    await press('color-tool-pick')
    await settle()
    expect(dispatch).toHaveBeenCalledWith('nuxy://com.nuxy.color-tool')
    expect(c.state.notice).toBe(t('pick.required', { programs: 'gjs (gjs)' }))
  })

  it('a deeplink path only fills the omnibar', () => {
    c.applyDeeplink('00ff00')
    expect(lastOmnibarValue()).toBe('#00ff00')
    omnibar.mockClear()
    c.applyDeeplink('rm -rf')
    expect(omnibar).not.toHaveBeenCalled()
  })

  it('an image attachment loads its palette into the empty query', async () => {
    c.setAttachments([
      { kind: 'image', path: PATH, mime: 'image/png', width: 1, height: 1, size: 1, sha1: SHA },
    ])
    await settle()
    expect(calls.find((x) => x.channel === 'palette')?.payload).toEqual({ path: PATH })
    expect(c.rows.map((r) => r.key).slice(0, 2)).toEqual(['image:0', 'image:1'])
  })
})
