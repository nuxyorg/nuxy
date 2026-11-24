// cspell:words kalp
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createSymbols, EXT_ID } from '../backend.ts'
import manifest from '../manifest.json'
import { t } from './helpers.ts'

type ExecResult = { stdout: string; stderr?: string; code: number }

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let settings: Record<string, unknown>
let stored: unknown
let programs: Record<string, (args: string[]) => ExecResult>
let calls: Array<{ prog: string; args: string[] }>

function setup(
  env: Record<string, string> = { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'sway' },
  locale = 'en'
) {
  settings = {}
  stored = null
  programs = {}
  calls = []
  ;({ core, handlers, publicChannels } = createMockCore({
    settings: {
      read: vi.fn(async (k: string) => settings[k] ?? null),
      write: vi.fn(async (k: string, v: unknown) => {
        settings[k] = v
      }),
    },
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: unknown) => {
        stored = data
      }),
    },
    shell: {
      open: vi.fn(),
      spawn: vi.fn(),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , , prog, ...rest] = args
        calls.push({ prog, args: rest })
        const h = programs[prog]
        if (!h)
          return {
            stdout: '',
            stderr: `timeout: failed to run command '${prog}': No such file or directory`,
            code: 127,
          }
        return h(rest)
      }),
    },
  }))
  core.i18n.t = vi.fn(t)
  core.i18n.locale = locale
  createSymbols(core, { env, platform: 'linux', sleep: async () => {} })
}

const query = (q: string) => handlers.query({ query: q })
const evaluate = (text: string, extra: object = {}) => handlers.eval({ text, ...extra })

describe('symbols backend', () => {
  beforeEach(() => setup())

  it('registers a tool and a provider; public channels match the manifest', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'symbols' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'symbols' })
    expect([...publicChannels].sort()).toEqual([...manifest.ipc.public].sort())
    expect(manifest.id).toBe(EXT_ID)
    expect(manifest.permissions.sort()).toEqual(['clipboard', 'shell', 'storage'])
  })

  it('query: words search, with names in the UI language', async () => {
    const res = await query('heart')
    expect(res.mode).toBe('search')
    expect(res.items[0]).toMatchObject({ char: '❤️', name: 'red heart', section: 'result' })
    setup(undefined, 'tr')
    const tr = await query('kalp')
    expect(tr.items[0]).toMatchObject({ char: '❤️', name: 'kırmızı kalp' })
  })

  it('query: searchLanguages=ui searches the UI language and English only', async () => {
    settings.searchLanguages = 'ui'
    expect((await query('kalp')).items).toEqual([])
    settings.searchLanguages = 'all'
    expect((await query('kalp')).items[0].char).toBe('❤️')
  })

  it('query: identify mode for characters and code points', async () => {
    const res = await query('U+2013')
    expect(res.mode).toBe('identify')
    expect(res.items.map((i: any) => i.char)).toEqual(['–'])
    expect(res.identify[0].codepoints[0].name).toBe('EN DASH')
    const typed = await query('a\u200bb')
    expect(typed.identify.map((g: any) => g.invisible)).toEqual([false, true, false])
  })

  it('query: filters browse a category; an unknown filter says so', async () => {
    const res = await query('@roman')
    expect(res.mode).toBe('browse')
    expect(res.filter).toBe('roman')
    expect(res.items[0].char).toBe('Ⅰ')
    expect((await query('@bogus')).mode).toBe('badFilter')
  })

  it('choose copies through the clipboard permission and records a recent', async () => {
    const res = await handlers.choose({ char: '✓' })
    expect(core.clipboard.writeText).toHaveBeenCalledWith('✓')
    expect(res).toEqual({ copied: true, paste: false })
    const browse = await handlers.query({ query: '', browse: 'recents' })
    expect(browse.items[0]).toMatchObject({ char: '✓', section: 'recent' })
  })

  it('choose rejects anything that is not a short string without control characters', async () => {
    for (const char of ['', 'x'.repeat(100), 'a\nb', 42, null])
      expect(await handlers.choose({ char })).toEqual({ copied: false, paste: false })
    expect(core.clipboard.writeText).not.toHaveBeenCalled()
  })

  it('recents: newest first, no duplicates, capped by recentCount', async () => {
    settings.recentCount = '16'
    for (let i = 0; i < 20; i++) await handlers.choose({ char: String.fromCodePoint(0x2190 + i) })
    await handlers.choose({ char: '←' })
    const { recents } = await handlers.state()
    expect(recents).toHaveLength(16)
    expect(recents[0]).toBe('←')
    expect(new Set(recents).size).toBe(16)
  })

  it('favourites and recents are their own sidebar sections; empty query opens smileys', async () => {
    await handlers.choose({ char: '→' })
    expect(await handlers.toggleFavourite({ char: '★' })).toEqual({ favourite: true })
    const favs = await handlers.query({ query: '', browse: 'favourites' })
    expect(favs.items.map((i: any) => [i.char, i.section])).toEqual([['★', 'favourite']])
    const recents = await handlers.query({ query: '', browse: 'recents' })
    expect(recents.items[0]).toMatchObject({ char: '→', section: 'recent' })
    const home = await query('')
    expect(home.mode).toBe('browse')
    expect(home.filter).toBe('smileys')
    expect(home.items.length).toBeGreaterThan(100)
    expect(home.categories.some((c: any) => c.id === 'favourites' && c.count === 1)).toBe(true)
    expect(home.categories.some((c: any) => c.id === 'emoji' && c.count > 1900)).toBe(true)
    expect(await handlers.toggleFavourite({ char: '★' })).toEqual({ favourite: false })
  })

  it('browsing @emoji lists every emoji, not a 400-row cap', async () => {
    const res = await query('@emoji')
    expect(res.mode).toBe('browse')
    expect(res.filter).toBe('emoji')
    expect(res.items.length).toBeGreaterThan(1900)
    expect(res.truncated).toBe(false)
  })

  it('the skin tone applies to results and is saved as a setting', async () => {
    expect(await handlers.setTone({ tone: 'medium' })).toEqual({ tone: 'medium' })
    expect(settings.skinTone).toBe('medium')
    const res = await query('thumbsup')
    expect(res.items[0]).toMatchObject({ char: '👍🏽', base: '👍', tone: true })
    expect(await handlers.setTone({ tone: 'purple' })).toEqual({ tone: 'none' })
  })

  it('paste: only after choose, with the chosen character, wtype first', async () => {
    settings.autoPaste = true
    expect(await handlers.paste({ char: '✓' })).toEqual({ status: 'failed' })
    expect(await handlers.choose({ char: '✓' })).toEqual({ copied: true, paste: true })
    programs.wtype = () => ({ stdout: '', code: 0 })
    expect(await handlers.paste({ char: 'rm -rf' })).toEqual({ status: 'failed' })
    expect(await handlers.paste({ char: '✓' })).toEqual({ status: 'ok', method: 'wtype' })
    expect(calls.at(-1)).toEqual({ prog: 'wtype', args: ['--', '✓'] })
  })

  it('paste: on GNOME Wayland without ydotool it reports why', async () => {
    setup({ XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' })
    settings.autoPaste = true
    await handlers.choose({ char: '✓' })
    expect(await handlers.paste({ char: '✓' })).toEqual({
      status: 'unsupported',
      blocker: 'gnome-wayland',
    })
    expect(calls.map((c) => c.prog)).toEqual(['ydotool'])
    expect(await handlers.pasteSupport()).toEqual({
      methods: ['ydotool'],
      blocker: 'gnome-wayland',
    })
  })

  it('paste is refused when the setting is off', async () => {
    await handlers.choose({ char: '✓' })
    expect(await handlers.paste({ char: '✓' })).toEqual({ status: 'failed' })
    expect(calls).toEqual([])
  })

  it('provider: :tada shows the top matches as one row; Enter copies the first', async () => {
    const res = await evaluate(':tada')
    expect(res.items).toHaveLength(1)
    const [item] = res.items
    expect(item.title.split('  ')[0]).toBe('🎉')
    expect(item.title.split('  ').length).toBeLessThanOrEqual(5)
    expect(item).toMatchObject({
      id: `${EXT_ID}:symbols`,
      subtitle: t('provider.subtitle', { name: 'party popper' }),
      icon: 'smile',
      execute: { channel: 'copy', payload: { char: '🎉' } },
      openTool: EXT_ID,
      toolQuery: ':tada',
    })
    expect(await handlers.copy({ char: '🎉' })).toEqual({ hide: true })
    expect(core.clipboard.writeText).toHaveBeenCalledWith('🎉')
    expect((await handlers.state()).recents).toEqual(['🎉'])
  })

  it('provider: an exact shortcode is more confident; sym words work too', async () => {
    const exact = (await evaluate(':tada:')).items[0]
    const prefix = (await evaluate(':tad')).items[0]
    expect(exact.confidence).toBeGreaterThan(prefix.confidence)
    const arrows = (await evaluate('sym arrow')).items[0]
    expect(arrows.title).toContain('→')
  })

  it('provider: silent for other text, no matches and the glance', async () => {
    for (const text of ['hello', ':zzzzzzzz', ':', 'sym'])
      expect((await evaluate(text)).items).toEqual([])
    expect((await evaluate(':tada', { glance: true })).items).toEqual([])
  })

  it('settings are normalised', async () => {
    settings = { skinTone: 'dark', autoPaste: 'yes', recentCount: '7', searchLanguages: 'all' }
    expect(await handlers.settings()).toEqual({
      skinTone: 'dark',
      emojiStyle: 'native',
      autoPaste: false,
      recentCount: 32,
      searchLanguages: 'all',
    })
  })
})
