/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi } from 'vitest'
import { looksLikeRequest, suggest, TARGETS } from '../utils/suggest.ts'
import type { Resolved } from '../utils/resolver.ts'

function setup(resolved: Resolved | null | Error, targetItems: unknown = []) {
  const resolver = {
    resolve: vi.fn(async () => {
      if (resolved instanceof Error) throw resolved
      return resolved
    }),
  }
  const invoke = vi.fn(
    async (_id: string, _channel: string, payload?: unknown): Promise<unknown> => ({
      success: true,
      data: {
        items:
          resolved &&
          !(resolved instanceof Error) &&
          (payload as { text: string }).text === resolved.query
            ? targetItems
            : [],
      },
    })
  )
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { deps: { resolver, invoke, log }, resolver, invoke }
}

describe('looksLikeRequest', () => {
  it.each(['8 kere 84 kaç eder', "Antalya'da hava", 'remind me to call mom', 'spotify aç'])(
    'asks the model for %s',
    (t) => expect(looksLikeRequest(t)).toBe(true)
  )
  it.each(['firefox', 'calc', '8*84', '12 + 4', '', '  ', 'x'.repeat(250) + ' y'])(
    'skips %s',
    (t) => expect(looksLikeRequest(t)).toBe(false)
  )
})

describe('suggest', () => {
  it('shows the target provider’s own result as the top card', async () => {
    const { deps, invoke } = setup({ tool: 'calculate', query: '8*84' }, [
      { id: 'calc-result', title: '= 672', subtitle: 'Calculator Provider', value: 672 },
    ])
    const items = await suggest('8 kere 84 kaç eder', deps)
    expect(invoke).toHaveBeenCalledWith('com.nuxy.calculator', 'eval', {
      text: '8 kere 84 kaç eder',
    })
    expect(invoke).toHaveBeenCalledWith('com.nuxy.calculator', 'eval', { text: '8*84' })
    expect(items).toEqual([
      {
        id: 'calc-result',
        title: '= 672',
        subtitle: '8*84',
        value: 672,
        providerId: 'com.nuxy.calculator',
        display: 'card',
        confidence: 1,
      },
    ])
  })

  it('reads the bare handler result core.extensions.invoke resolves with in a worker', async () => {
    const { deps } = setup({ tool: 'calculate', query: '8*84' })
    deps.invoke.mockImplementation(async (_id: string, _channel: string, payload?: unknown) =>
      (payload as { text: string }).text === '8*84'
        ? { items: [{ id: 'calc-result', title: '= 672', value: 672 }] }
        : { items: [] }
    )
    const items = await suggest('8 kere 84 kaç eder', deps)
    expect(items).toEqual([
      expect.objectContaining({ title: '= 672', providerId: 'com.nuxy.calculator' }),
    ])
  })

  it('keeps the target item’s action so Enter runs it on that provider', async () => {
    const { deps } = setup({ tool: 'reminder', query: 'hatırlat 10dk çay' }, [
      {
        id: 'com.nuxy.reminders',
        title: 'Hatırlatıcı ekle',
        subtitle: '10 dk sonra: çay',
        execute: { channel: 'create', payload: { text: 'hatırlat 10dk çay' } },
      },
      { id: 'other', title: 'second row' },
    ])
    const items = await suggest('10 dakika sonra çayı hatırlat', deps)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      providerId: 'com.nuxy.reminders',
      execute: { channel: 'create', payload: { text: 'hatırlat 10dk çay' } },
      subtitle: 'hatırlat 10dk çay · 10 dk sonra: çay',
      display: 'card',
    })
  })

  it('stays out of the way when the provider already understands the typed text', async () => {
    const { deps, invoke } = setup({ tool: 'weather', query: 'hava Ankara' })
    invoke.mockImplementation(async (_id: string, _ch: string, p?: unknown) => ({
      success: true,
      data: { items: [{ id: 'weather', title: `card for ${(p as { text: string }).text}` }] },
    }))
    expect(await suggest('ankara hava nasıl', deps)).toEqual([])
    expect(invoke).toHaveBeenCalledWith('com.nuxy.weather', 'eval', { text: 'ankara hava nasıl' })
  })

  it('routes every tool to its provider', () => {
    expect(TARGETS).toEqual({
      calculate: 'com.nuxy.calculator',
      convert: 'com.nuxy.calculator',
      weather: 'com.nuxy.weather',
      world_time: 'com.nuxy.world-clock',
      reminder: 'com.nuxy.reminders',
      calendar_event: 'com.nuxy.calendar',
    })
  })

  it('returns nothing for text that does not look like a request (no model call)', async () => {
    const { deps, resolver } = setup({ tool: 'calculate', query: '1' })
    expect(await suggest('firefox', deps)).toEqual([])
    expect(resolver.resolve).not.toHaveBeenCalled()
  })

  it('returns nothing when no tool fits, the model fails or the target has no result', async () => {
    expect(await suggest('selam naber', setup(null).deps)).toEqual([])
    expect(await suggest('selam naber', setup(new Error('still loading')).deps)).toEqual([])
    expect(
      await suggest('hava xyzabc', setup({ tool: 'weather', query: 'hava xyzabc' }).deps)
    ).toEqual([])
  })

  it('returns nothing when the target provider is missing or fails', async () => {
    const { deps, invoke } = setup({ tool: 'weather', query: 'hava Ankara' })
    invoke.mockResolvedValueOnce({ success: false, error: 'Target extension not found' } as never)
    expect(await suggest('ankara hava nasıl', deps)).toEqual([])
    invoke.mockRejectedValueOnce(new Error('timeout'))
    expect(await suggest('ankara hava nasıl', deps)).toEqual([])
  })

  it('asks with a short budget and supersedes older suggestions', async () => {
    const { deps, resolver } = setup(null)
    await suggest('ankara hava nasıl', deps)
    expect(resolver.resolve).toHaveBeenCalledWith(
      'ankara hava nasıl',
      expect.objectContaining({ supersede: true })
    )
  })
})
