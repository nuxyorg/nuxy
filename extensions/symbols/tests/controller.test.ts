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
import { COLS, SymbolsController } from '../controller.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'
import enLocale from '../locales/en.json'
import type {
  PastePlan,
  PasteResult,
  SearchResponse,
  SymbolItem,
  SymbolSettings,
} from '../types.ts'
import { t } from './helpers.ts'

const enTranslations = flattenTranslations(enLocale)

const item = (char: string, extra: Partial<SymbolItem> = {}): SymbolItem => ({
  char,
  base: char,
  name: `name of ${char}`,
  uname: '',
  codes: [],
  emoji: false,
  tone: false,
  favourite: false,
  section: 'result',
  label: null,
  entity: null,
  ...extra,
})

const response = (query: string, browse = 'smileys'): SearchResponse => ({
  mode: query ? 'search' : 'browse',
  filter: query ? null : browse === 'favourites' || browse === 'recents' ? null : (browse as any),
  items: query
    ? Array.from({ length: 20 }, (_, i) => item(String.fromCodePoint(0x2190 + i)))
    : [item('👍', { emoji: true, tone: true, uname: 'THUMBS UP SIGN' }), item('✓')],
  identify: [],
  truncated: false,
  categories: [
    { id: 'smileys', count: 2, icon: '😀' },
    { id: 'arrows', count: 20, icon: '→' },
  ],
})

let calls: Array<{ channel: string; payload: any }>
let c: SymbolsController
let clipboard: ReturnType<typeof vi.fn>
let toast: ReturnType<typeof vi.fn>
let hide: ReturnType<typeof vi.fn>
let settings: SymbolSettings
let plan: PastePlan
let pasteResult: PasteResult
let delayQuery: string | null

const settle = () => vi.advanceTimersByTimeAsync(0)
const all = (): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (id: string) => {
  const a = all().find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
/** Arrow groups (their children are what `flattenShellActions` keeps). */
const group = (id: string) => {
  const a = c.getKeyActions().find((x) => x.id === id)
  if (!a?.children) throw new Error(`no group ${id}`)
  return a
}
const isActive = (id: string) => action(id).activeOn?.() ?? true
const press = async (id: string) => {
  expect(isActive(id)).toBe(true)
  action(id).handler?.()
  await settle()
}
const typeQuery = async (q: string) => {
  c.setQuery(q)
  await settle()
}

describe('SymbolsController', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    settings = { ...DEFAULT_SETTINGS }
    plan = { methods: ['wtype', 'ydotool'], blocker: 'missing-tool' }
    pasteResult = { status: 'ok', method: 'wtype' }
    delayQuery = null
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    toast = vi.fn()
    window.UI.toast = toast
    hide = (window.core as any).window.hide
    hide.mockClear()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'query' && payload.query === delayQuery) {
        await new Promise((r) => setTimeout(r, 50))
      }
      const data: Record<string, unknown> = {
        settings,
        pasteSupport: plan,
        query: channel === 'query' ? response(payload.query, payload.browse) : null,
        choose: { copied: true, paste: settings.autoPaste },
        paste: pasteResult,
        toggleFavourite: { favourite: true },
        setTone: { tone: payload?.tone },
      }
      return { success: true, data: data[channel] }
    })
    c = new SymbolsController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads settings and paste support, then browses', () => {
    expect(calls.map((x) => x.channel)).toEqual(['settings', 'pasteSupport', 'query'])
    expect(c.items.map((i) => i.char)).toEqual(['👍', '✓'])
    // List focus rule: nothing is selected until ↓ moves focus out of the omnibar.
    expect(c.selected).toBeNull()
    expect(isActive('symbols-copy')).toBe(false)
    c.enterList()
    expect(c.selected?.char).toBe('👍')
  })

  it('↓ / ↑ hand focus between the omnibar and the grid; typing gives it back', async () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    group('symbols-enter-list').children!.find((x) => x.key === 'ArrowDown')!.handler!()
    expect(c.state.listFocused).toBe(true)
    expect(omni).toHaveBeenLastCalledWith('hide')
    group('symbols-navigate').children!.find((x) => x.key === 'ArrowUp')!.handler!()
    expect(c.state.listFocused).toBe(false)
    expect(omni).toHaveBeenLastCalledWith('show')
    c.enterList()
    await typeQuery('arrow')
    expect(c.state.listFocused).toBe(false)
    expect(c.selected).toBeNull()
    expect(c.target?.char).toBe('←') // Enter takes the first result
  })

  it('typing queries the backend; a stale answer is dropped', async () => {
    delayQuery = 'slow'
    c.setQuery('slow')
    c.setQuery('fast')
    await vi.advanceTimersByTimeAsync(100)
    expect(c.state.response?.items.length).toBe(20)
    expect(c.state.query).toBe('fast')
    expect(calls.filter((x) => x.channel === 'query').map((x) => x.payload)).toEqual([
      { query: '', browse: 'smileys' },
      { query: 'slow' },
      { query: 'fast' },
    ])
  })

  it('category ↑↓ changes the browse section; → and Enter open the grid', async () => {
    expect(c.state.focus).toBe('grid')
    c.focusCategories()
    expect(c.state.focus).toBe('categories')
    expect(c.categoryIndex).toBe(0)
    c.moveCategory(1)
    await settle()
    expect(c.state.browseSection).toBe('arrows')
    expect(calls.at(-1)?.payload).toEqual({ query: '', browse: 'arrows' })
    c.enterGrid()
    expect(c.state.focus).toBe('grid')
    c.select(0)
    c.moveLeft()
    expect(c.state.focus).toBe('categories')
  })

  it('arrows move through the grid: ←→ by one, ↑↓ by a row, clamped', async () => {
    await typeQuery('arrow')
    const nav = group('symbols-navigate')
    const child = (key: string) => nav.children!.find((x) => x.key === key)!.handler!()
    child('ArrowRight')
    expect(c.state.selectedIndex).toBe(1)
    child('ArrowDown')
    expect(c.state.selectedIndex).toBe(1 + COLS)
    child('ArrowDown')
    child('ArrowDown')
    expect(c.state.selectedIndex).toBe(19)
    child('ArrowUp')
    expect(c.state.selectedIndex).toBe(19 - COLS)
    c.select(0)
    child('ArrowLeft')
    child('ArrowUp')
    expect(c.state.selectedIndex).toBe(0)
  })

  it('Enter copies through the backend and keeps Nuxy open when auto-paste is off', async () => {
    c.enterList()
    await press('symbols-copy')
    expect(calls.find((x) => x.channel === 'choose')?.payload).toEqual({ char: '👍' })
    expect(toast).toHaveBeenCalledWith(t('toast.copied', { char: '👍' }))
    expect(hide).not.toHaveBeenCalled()
    expect(calls.some((x) => x.channel === 'paste')).toBe(false)
  })

  it('Enter with auto-paste hides Nuxy and pastes the character', async () => {
    settings.autoPaste = true
    c.disconnect()
    c = new SymbolsController(() => {})
    c.connect()
    await settle()
    c.enterList()
    await press('symbols-copy')
    expect(hide).toHaveBeenCalled()
    expect(calls.find((x) => x.channel === 'paste')?.payload).toEqual({ char: '👍' })
  })

  it('auto-paste that cannot work says why instead of failing silently', async () => {
    settings.autoPaste = true
    plan = { methods: ['ydotool'], blocker: 'gnome-wayland' }
    pasteResult = { status: 'unsupported', blocker: 'gnome-wayland' }
    c.disconnect()
    c = new SymbolsController(() => {})
    c.connect()
    await settle()
    expect(c.state.notice).toBe(t('paste.gnome-wayland'))
    c.enterList()
    await press('symbols-copy')
    expect(c.state.notice).toBe(t('paste.gnome-wayland'))
  })

  it('⇧Enter copies the selected escape form; Ctrl+↑↓ picks the form', async () => {
    await typeQuery('arrow')
    c.enterList()
    expect(c.forms.map((f) => f.id)).toContain('js')
    await press('symbols-copy-form')
    expect(clipboard).toHaveBeenLastCalledWith('←')
    const formNav = group('symbols-form')
    formNav.children!.find((x) => x.key === 'ArrowDown')!.handler!()
    expect(c.state.formIndex).toBe(1)
    await press('symbols-copy-form')
    expect(clipboard).toHaveBeenLastCalledWith('U+2190')
  })

  it('Ctrl+C copies the code point', async () => {
    c.enterList()
    await press('symbols-copy-codepoint')
    expect(clipboard).toHaveBeenLastCalledWith('U+1F44D')
  })

  it('Tab cycles the skin tone for emoji that have one, and searches again', async () => {
    c.enterList()
    expect(isActive('symbols-tone')).toBe(true)
    await press('symbols-tone')
    expect(calls.find((x) => x.channel === 'setTone')?.payload).toEqual({ tone: 'light' })
    expect(c.state.settings.skinTone).toBe('light')
    expect(calls.filter((x) => x.channel === 'query')).toHaveLength(2)
    c.select(1)
    expect(isActive('symbols-tone')).toBe(false)
  })

  it('Ctrl+F toggles a favourite', async () => {
    c.enterList()
    await press('symbols-favourite')
    expect(calls.find((x) => x.channel === 'toggleFavourite')?.payload).toEqual({ char: '👍' })
  })

  it('the search placeholder is set', () => {
    expect(window.core!.shell!.setSearchPlaceholder).toHaveBeenCalled()
  })
})
