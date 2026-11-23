// cspell:words cret normalised
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register, MAX_PROVIDER_INPUT } from '../backend.ts'
import manifest from '../manifest.json'
import { jwt, t } from './helpers.ts'

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let settings: Record<string, unknown>

function setup(values: Record<string, unknown> = {}): void {
  settings = values
  ;({ core, handlers, publicChannels } = createMockCore({
    settings: {
      read: vi.fn(async (key: string) => settings[key] ?? null),
      write: vi.fn(),
    },
  }))
  core.i18n.t = vi.fn(t)
  core.i18n.locale = 'en'
  register(core)
}

const evaluate = (text: string, extra: object = {}) => handlers.eval({ text, ...extra })

describe('dev-toolkit backend', () => {
  beforeEach(() => setup())

  it('registers a tool and a provider; only eval is public', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'dev-toolkit' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'dev-toolkit' })
    expect([...publicChannels]).toEqual(['eval'])
    expect(manifest.ipc.public).toEqual(['eval'])
    expect(manifest.permissions).toEqual([])
  })

  it('answers a high-confidence input with one copyable row that opens in the tool', async () => {
    const res = await evaluate('0x1F4')
    expect(res.items).toEqual([
      expect.objectContaining({
        id: 'com.nuxy.dev-toolkit:number',
        title: '500',
        subtitle: 'Dev Toolkit · Number',
        value: '500',
        icon: 'code',
        confidence: 0.95,
        toolQuery: '0x1F4',
      }),
    ])
  })

  it('answers a JWT and a cron line', async () => {
    const token = jwt({ alg: 'RS256' }, { sub: 'user_42' })
    expect((await evaluate(token)).items[0].title).toBe('JWT · RS256 · sub user_42')
    expect((await evaluate('0 3 * * 1')).items[0].title).toBe('At 03:00 on Monday')
  })

  it('stays silent for low-confidence input, the empty query and the glance', async () => {
    for (const text of ['MTIz', 'hello', '42', '{"a":1}', '{"a":1', '']) {
      expect((await evaluate(text)).items).toEqual([])
    }
    expect((await evaluate('0x1F4', { glance: true })).items).toEqual([])
    expect((await handlers.eval(null)).items).toEqual([])
  })

  it('respects the inlineAnswers setting', async () => {
    setup({ inlineAnswers: false })
    expect((await evaluate('0x1F4')).items).toEqual([])
  })

  it('stays under the 300 ms budget with 1 MB input', async () => {
    const big = `{"a":"${'x'.repeat(1024 * 1024 - 8)}"}`
    const start = performance.now()
    await evaluate(big)
    await evaluate('A'.repeat(1024 * 1024))
    await evaluate('x'.repeat(MAX_PROVIDER_INPUT + 1))
    expect(performance.now() - start).toBeLessThan(300)
  })

  it('privacy: never writes input to storage', async () => {
    for (const text of ['0x1F4', jwt({ alg: 'HS256' }, { secret: 's3cret' }), 'hello'])
      await evaluate(text)
    await handlers.settings()
    expect(core.storage.write).not.toHaveBeenCalled()
    expect(core.settings.write).not.toHaveBeenCalled()
  })

  it('settings returns the normalised settings', async () => {
    setup({ jsonIndent: '4', extraTimezones: 'Asia/Tokyo, bogus' })
    expect(await handlers.settings()).toMatchObject({
      jsonIndent: '4',
      extraTimezones: ['Asia/Tokyo'],
      passwordLength: 24,
    })
  })
})
