/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { CoreContext } from '@nuxyorg/extension-sdk'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { flattenTranslations } from '@nuxyorg/core'
import { register } from '../backend.ts'
import manifest from '../manifest.json'
import enLocale from '../locales/en.json'
import fixture from './fixtures/gweather-cities.ts'
import type { EvalResult, ListResult, SavedCity } from '../types.ts'

const en = flattenTranslations(enLocale) as Record<string, string>
function t(key: string, vars: Record<string, string | number> = {}, count?: number): string {
  const plural = count === undefined ? undefined : en[`${key}__${count === 1 ? 'one' : 'other'}`]
  const tpl = plural ?? en[key] ?? key
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

// Captured: `gsettings get org.gnome.clocks world-clocks`
const GNOME_TOKYO =
  "[{'location': <(uint32 2, <('Tokyo', 'RJTI', true, [(0.62191898430954862, 2.4408429589140699)], [(0.62282074357417661, 2.4391218722853854)])>)>}]\n"

type Exec = (cmd: string, args: string[]) => { stdout: string; stderr?: string; code: number }

describe('world-clock backend', () => {
  let core: CoreContext
  let handlers: Record<string, (payload?: unknown) => Promise<unknown>>
  let publicChannels: Set<string>
  let storage: Record<string, unknown>
  let settings: Record<string, unknown>
  let gsettingsValue: string | null
  let execImpl: Exec
  let execCalls: Array<{ cmd: string; args: string[] }>

  const defaultExec: Exec = (cmd, args) => {
    if (cmd === 'python3') return { stdout: JSON.stringify(fixture), code: 0 }
    if (cmd === 'gsettings' && args[0] === 'get' && args[1] === 'org.gnome.clocks') {
      return gsettingsValue === null
        ? { stdout: '', stderr: 'No such schema', code: 1 }
        : { stdout: gsettingsValue, code: 0 }
    }
    if (cmd === 'gsettings' && args[0] === 'get') return { stdout: "'24h'\n", code: 0 }
    if (cmd === 'gsettings' && args[0] === 'set') {
      gsettingsValue = args[3]
      return { stdout: '', code: 0 }
    }
    return { stdout: '', code: 1 }
  }

  function setup(): void {
    ;({ core, handlers, publicChannels } = createMockCore({
      shell: {
        exec: vi.fn(async (cmd: string, args: string[]) => {
          execCalls.push({ cmd, args })
          return execImpl(cmd, args)
        }),
      },
      storage: {
        read: vi.fn(async (f: string) => storage[f] ?? null),
        write: vi.fn(async (f: string, d: unknown) => {
          storage[f] = JSON.parse(JSON.stringify(d))
        }),
      },
      settings: {
        read: vi.fn(async (k: string) => settings[k] ?? null),
        write: vi.fn(),
      },
      i18n: { locale: 'en', dir: 'ltr', t },
    }) as never)
    register(core)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 10, 11, 32)))
    storage = {}
    settings = {}
    gsettingsValue = GNOME_TOKYO
    execImpl = defaultExec
    execCalls = []
    setup()
  })

  afterEach(() => vi.useRealTimers())

  const evalText = async (text: string) => (await handlers.eval({ text })) as EvalResult
  const gsettingsSets = () => execCalls.filter((c) => c.cmd === 'gsettings' && c.args[0] === 'set')

  it('registers a tool and a provider, eval is the only public channel', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'world-clock' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'world-clock' })
    expect([...publicChannels]).toEqual(['eval'])
    expect(manifest.ipc.public).toEqual(['eval'])
    expect(manifest.providerType).toBe('result')
    expect(manifest.providerGlance).toBe(true)
    expect(manifest.category).toBe('productivity')
  })

  it('runs the GWeather helper isolated, with arguments passed positionally', async () => {
    await evalText('tokyo')
    const call = execCalls.find((c) => c.cmd === 'python3')!
    expect(call.args.slice(0, 2)).toEqual(['-I', '-c'])
    expect(call.args[3]).toBe('all')
    expect(storage['catalog.json']).toMatchObject({ version: 1 })
  })

  describe('inline cards', () => {
    it('city clock card', async () => {
      const { items } = await evalText('tokyo saat')
      expect(items).toHaveLength(1)
      expect(items[0].value).toBe('Tokyo 20:32')
      expect(items[0].title).toBe('Tue · +6 hours · Asia/Tokyo')
      // Shift+Enter on the card opens the tool filtered to the city.
      expect(items[0].toolQuery).toBe('Tokyo')
    })

    it('conversion card honours the source city', async () => {
      const { items } = await evalText('istanbul 15:00 → tokyo')
      expect(items[0].value).toBe('Tokyo 21:00')
      expect(items[0].title).toBe('15:00 Istanbul → Tokyo · Tue · +6 hours')
      const back = await evalText('tokyo 09:00 → new york')
      expect(back.items[0].value).toBe('New York 19:00')
      expect(back.items[0].title).toBe('09:00 Tokyo → New York · Mon (yesterday) · -14 hours')
    })

    it('list card shows the saved cities', async () => {
      const { items } = await evalText('saat')
      expect(items[0].value).toBe('Tokyo 20:32')
    })

    it('returns nothing for unrelated text', async () => {
      expect((await evalText('tokyo drift')).items).toEqual([])
      expect((await evalText('')).items).toEqual([])
    })

    it('glance shows the first city', async () => {
      await handlers.list()
      const { items } = (await handlers.eval({ text: '', glance: true })) as EvalResult
      expect(items).toEqual([
        {
          id: 'com.nuxy.world-clock',
          title: 'Tokyo 20:32',
          glanceShort: '20:32',
          subtitle: 'Asia/Tokyo · +6 hours',
        },
      ])
    })

    it('glance is empty without cities', async () => {
      gsettingsValue = '@aa{sv} []'
      setup()
      await handlers.list()
      expect(((await handlers.eval({ text: '', glance: true })) as EvalResult).items).toEqual([])
    })
  })

  describe('city list and GNOME Clocks sync', () => {
    it('reads Tokyo from GNOME Clocks and resolves its zone', async () => {
      const res = (await handlers.list()) as ListResult
      expect(res.cities.map((c) => [c.name, c.tz, c.code])).toEqual([
        ['Tokyo', 'Asia/Tokyo', 'RJTI'],
      ])
      expect(res.gnome).toEqual({ available: true, sync: true })
      expect(res.gweather).toBe(true)
      expect(res.hour12).toBe(false)
      expect(gsettingsSets()).toHaveLength(0)
    })

    it('adding writes back to GNOME Clocks, keeping the existing entry intact', async () => {
      await handlers.list()
      const res = (await handlers.add({ id: 'KNYC|New York' })) as ListResult
      expect(res.cities.map((c) => c.name)).toEqual(['Tokyo', 'New York'])
      expect(gsettingsSets()).toHaveLength(1)
      expect(gsettingsValue).toContain(
        "('Tokyo', 'RJTI', true, [(0.6219189843095486, 2.44084295891407)]"
      )
      expect(gsettingsValue).toContain("('New York', 'KNYC', true,")
    })

    it('does not touch GNOME Clocks when sync is off', async () => {
      settings.syncWithGnomeClocks = false
      storage['cities.json'] = { cities: [] }
      const listed = (await handlers.list()) as ListResult
      expect(listed.cities).toEqual([])
      await handlers.add({ id: 'KNYC|New York' })
      expect(gsettingsSets()).toHaveLength(0)
      expect((storage['cities.json'] as { cities: SavedCity[] }).cities[0].name).toBe('New York')
    })

    it('removes and reorders', async () => {
      await handlers.list()
      await handlers.add({ id: 'KNYC|New York' })
      await handlers.add({ id: 'LTBA|Istanbul' })
      const r = (await handlers.reorder({
        ids: ['LTBA|Istanbul', 'RJTI|Tokyo', 'KNYC|New York'],
      })) as ListResult
      expect(r.cities.map((c) => c.name)).toEqual(['Istanbul', 'Tokyo', 'New York'])
      const d = (await handlers.remove({ ids: ['RJTI|Tokyo'] })) as ListResult
      expect(d.cities.map((c) => c.name)).toEqual(['Istanbul', 'New York'])
      expect(gsettingsValue).not.toContain('Tokyo')
      await expect(handlers.reorder({ ids: ['LTBA|Istanbul'] })).rejects.toThrow()
      await expect(handlers.add({ id: 'nope' })).rejects.toThrow()
    })

    it('works without the GNOME Clocks schema', async () => {
      gsettingsValue = null
      setup()
      const res = (await handlers.list()) as ListResult
      expect(res.gnome.available).toBe(false)
      await handlers.add({ id: 'RJTI|Tokyo' })
      expect(gsettingsSets()).toHaveLength(0)
    })
  })

  describe('fallback without GWeather', () => {
    beforeEach(() => {
      execImpl = (cmd, args) =>
        cmd === 'python3'
          ? { stdout: '', stderr: 'gweather unavailable', code: 3 }
          : defaultExec(cmd, args)
      setup()
    })

    it('uses the built-in city table', async () => {
      const res = (await handlers.list()) as ListResult
      expect(res.gweather).toBe(false)
      expect((await evalText('15:00 londra')).items[0].value).toBe('Londra 12:00')
      const search = (await handlers.search({ query: 'buenos' })) as {
        cities: Array<{ tz: string }>
      }
      expect(search.cities[0].tz).toBe('America/Argentina/Buenos_Aires')
    })

    it('survives a missing python3 (ENOENT)', async () => {
      execImpl = (cmd, args) => {
        if (cmd === 'python3') throw new Error('spawn python3 ENOENT')
        return defaultExec(cmd, args)
      }
      setup()
      expect((await evalText('tokyo')).items[0].value).toBe('Tokyo 20:32')
    })
  })

  it('search returns GWeather cities', async () => {
    const res = (await handlers.search({ query: 'york' })) as { cities: Array<{ name: string }> }
    expect(res.cities.map((c) => c.name)).toEqual(['York', 'York', 'New York'])
  })
})
