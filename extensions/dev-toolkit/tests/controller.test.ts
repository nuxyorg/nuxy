// cspell:words colour Ijoxf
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
      openTool: vi.fn(),
    },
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
import { DevToolkitController, LARGE_INPUT } from '../controller.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'
import enLocale from '../locales/en.json'
import { NOW, b64url } from './helpers.ts'

const enTranslations = flattenTranslations(enLocale)
const API = '{"data":{"items":[{"id":1,"name":"a"},{"id":2,"name":"b"}]},"ok":true}'

let calls: Array<{ channel: string; payload: unknown }>
let c: DevToolkitController
let clipboard: ReturnType<typeof vi.fn>
let omnibar: ReturnType<typeof vi.fn>
let openTool: ReturnType<typeof vi.fn>

const settle = () => vi.advanceTimersByTimeAsync(0)
const all = (): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (id: string) => {
  const a = all().find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const press = async (id: string) => {
  const a = action(id)
  expect(a.activeOn?.() ?? true).toBe(true)
  a.handler?.()
  await settle()
}
const select = (key: string) => {
  const i = c.rows.findIndex((r) => r.key === key)
  if (i < 0) throw new Error(`no row ${key}`)
  c.select(i)
}
/** The omnibar echoes what the tool set into it, as the shell does. */
const typeQuery = async (q: string) => {
  c.setQuery(q)
  await settle()
}
/** The last text set into the omnibar (ignores the 'show' / 'hide' focus handoffs). */
const lastOmnibarValue = () =>
  (
    omnibar.mock.calls
      .map((call) => call[0])
      .filter((a) => typeof a === 'object')
      .at(-1) as {
      value: string
    }
  ).value

describe('DevToolkitController', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    calls = []
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    omnibar = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    omnibar.mockClear()
    openTool = window.core!.shell!.openTool as ReturnType<typeof vi.fn>
    openTool.mockClear()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      return { success: true, data: { ...DEFAULT_SETTINGS, passwordLength: 16 } }
    })
    c = new DevToolkitController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads the settings once and sends no input to the backend', async () => {
    await typeQuery(API)
    await typeQuery('eyJhIjoxfQ==')
    expect(calls.map((x) => x.channel)).toEqual(['settings'])
  })

  it('the empty query lists the generators', () => {
    expect(c.rows.map((r) => r.key)).toEqual([
      'generate:uuid7',
      'generate:uuid4',
      'generate:ulid',
      'generate:tokenHex',
      'generate:tokenB64',
      'generate:password',
      'generate:unix',
    ])
    expect(c.rows.find((r) => r.key === 'generate:password')?.label).toBe(
      'Password (16 characters)'
    )
  })

  it('Example 4: ↓ to UUID v7, Enter copies the value shown, Ctrl+G makes a new one', async () => {
    select('generate:uuid7')
    const shown = c.selected!.preview!
    expect(shown).toMatch(/^[0-9a-f-]{36}$/)
    await press('dev-toolkit-copy')
    expect(clipboard).toHaveBeenCalledWith(shown)
    await press('dev-toolkit-regenerate')
    expect(c.selected!.preview).not.toBe(shown)
  })

  it('→ enters an overflowing detail panel; ↑↓ scroll it, ← returns, another row resets', async () => {
    c.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    select('generate:uuid7')
    await press('dev-toolkit-focus-detail-arrow')
    expect(c.state.detailFocused).toBe(true)
    expect(action('dev-toolkit-navigate-pos').activeOn!()).toBe(false)
    expect(action('dev-toolkit-scroll-pos').activeOn!()).toBe(true)
    await press('dev-toolkit-blur-detail')
    expect(c.state.detailFocused).toBe(false)
    await press('dev-toolkit-focus-detail-arrow')
    select('generate:uuid4')
    expect(c.state.detailFocused).toBe(false)
  })

  it('Ctrl+G is only offered for generated values', async () => {
    await typeQuery(API)
    expect(action('dev-toolkit-regenerate').activeOn?.()).toBe(false)
  })

  it('groups rows by kind, best kind first, with section starts', async () => {
    await typeQuery('MTIz')
    const kinds = [...new Set(c.rows.map((r) => r.kind))]
    expect(kinds[0]).toBe('base64')
    expect(kinds).toContain('text')
    expect(c.rows.filter((r) => r.first).map((r) => r.kindLabel)).toEqual(
      kinds.map((k) => enTranslations[`kind.${k}`])
    )
  })

  it('Enter copies the selected result', async () => {
    await typeQuery('0x1F4')
    expect(c.target?.key).toBe('number:decimal')
    await press('dev-toolkit-copy')
    expect(clipboard).toHaveBeenCalledWith('500')
  })

  it('expensive rows are computed only when selected', async () => {
    await typeQuery('abc')
    const sha = c.rows.find((r) => r.key === 'text:sha256')!
    expect(sha.preview).toBeNull()
    select('text:sha256')
    await settle()
    await vi.waitFor(() =>
      expect(c.detail?.text).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
      )
    )
  })

  it('chain example: Base64 → JSON → path, with keys only', async () => {
    await typeQuery(b64url(API))
    expect(c.target?.key).toBe('base64:decode')
    await press('dev-toolkit-chain')
    expect(lastOmnibarValue()).toBe(API)
    await typeQuery(API)
    expect(c.crumbs).toEqual(['Base64', 'JSON'])
    expect(c.target?.key).toBe('json:pretty2')
    await press('dev-toolkit-chain')
    const shown = lastOmnibarValue()
    expect(shown).not.toContain('\n')
    await typeQuery(shown)
    expect(c.crumbs).toEqual(['Base64', 'JSON', 'JSON'])
    await typeQuery(`${shown} | .data.items[].id`)
    expect(c.crumbs).toEqual(['Base64', 'JSON', 'JSON', '.data.items[].id'])
    expect(c.target?.key).toBe('json:path')
    await press('dev-toolkit-copy')
    expect(clipboard).toHaveBeenLastCalledWith('1\n2')
  })

  it('chaining keeps the full multi-line value behind the one-line omnibar', async () => {
    await typeQuery(API)
    await press('dev-toolkit-chain') // Pretty (2)
    await typeQuery(lastOmnibarValue())
    expect(c.input).toContain('\n')
    select('json:minify')
    await press('dev-toolkit-copy')
    expect(clipboard).toHaveBeenLastCalledWith(API)
  })

  it('Backspace on the empty omnibar goes back one chain step', async () => {
    expect(action('dev-toolkit-back').activeOn?.()).toBe(false)
    await typeQuery('aGk=')
    await press('dev-toolkit-chain')
    await typeQuery('hi')
    expect(action('dev-toolkit-back').activeOn?.()).toBe(false) // text in the omnibar
    await typeQuery('')
    await press('dev-toolkit-back')
    expect(lastOmnibarValue()).toBe('aGk=')
    await typeQuery('aGk=')
    expect(c.state.chain).toEqual([])
    expect(c.crumbs).toEqual([])
  })

  it('Ctrl+S swaps to the conversion going the other way', async () => {
    await typeQuery('aGVsbG8gd29ybGQ=')
    expect(c.target?.key).toBe('base64:decode')
    c.select(0) // ↓ into the list: swapping moves the selection
    await press('dev-toolkit-swap')
    expect(c.selected?.key).toBe('text:base64')
    await press('dev-toolkit-swap')
    expect(c.selected?.key).toBe('base64:decode')
  })

  it('a hex colour hands over to Color Tool', async () => {
    await typeQuery('#ff8800')
    expect(c.target?.key).toBe('color:open')
    expect(action('dev-toolkit-copy').label).toBe('Open')
    await press('dev-toolkit-copy')
    expect(openTool).toHaveBeenCalledWith('com.nuxy.color-tool', '#ff8800')
  })

  it('input over 1 MB is converted only after Enter', async () => {
    const big = `[${'1,'.repeat(LARGE_INPUT / 2)}1]`
    await typeQuery(big)
    expect(c.rows.map((r) => r.key)).toEqual(['large'])
    expect(action('dev-toolkit-copy').label).toBe('Convert')
    await press('dev-toolkit-copy')
    expect(c.rows[0].kind).toBe('json')
    expect(clipboard).not.toHaveBeenCalled()
  })

  it('error rows show their message in the detail panel', async () => {
    await typeQuery('{"a":1')
    expect(c.target?.tone).toBe('error')
    c.select(0)
    await settle()
    expect(c.detail?.text).toMatch(/^Line 1, column 7:/)
  })

  it('arrow keys hand focus between the omnibar and the rows, and stay in range', async () => {
    await typeQuery('0x1F4')
    const nav = all().filter(
      (a) =>
        a.id?.startsWith('dev-toolkit-navigate') && (a.key === 'ArrowDown' || a.key === 'ArrowUp')
    )
    expect(nav).toHaveLength(2)
    expect(c.state.selectedIndex).toBe(-1) // list focus rule: typing selects nothing
    nav.find((a) => a.key === 'ArrowDown')!.handler!()
    expect(c.state.selectedIndex).toBe(0)
    expect(omnibar).toHaveBeenLastCalledWith('hide')
    c.select(999)
    expect(c.state.selectedIndex).toBe(c.rows.length - 1)
    c.select(0)
    all().find((a) => a.key === 'ArrowUp')!.handler!()
    expect(c.state.selectedIndex).toBe(-1)
    expect(omnibar).toHaveBeenLastCalledWith('show')
  })
})
