// cspell:words dolar exchangerate
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'

describe('calculator backend', () => {
  it('registers as a provider with the correct name', () => {
    const { core } = createMockCore()
    register(core)
    expect(core.registry.registerProvider).toHaveBeenCalledOnce()
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'calculator' })
  })

  it('exposes eval publicly, matching manifest.ipc.public', () => {
    const { core, publicChannels } = createMockCore()
    register(core)
    expect(publicChannels).toEqual(new Set(['eval']))
  })

  describe('eval handler', () => {
    let core: any
    let handlers: Record<string, (payload?: any) => Promise<any>>

    beforeEach(() => {
      ;({ core, handlers } = createMockCore())
      register(core)
    })

    it('returns one result item for simple addition', async () => {
      const res = await handlers.eval({ text: '2 + 2' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'calc-result',
        title: '= 4',
        subtitle: 'Calculator Provider',
        value: 4,
      })
    })

    it('returns empty items for invalid input', async () => {
      const res = await handlers.eval({ text: 'hello world' })
      expect(res.items).toHaveLength(0)
    })

    it('converts units inline when a target unit is given', async () => {
      const res = await handlers.eval({ text: '100 km to mi' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'unit-result',
        title: '= 62.13711922 mi',
        subtitle: '100 km → mi',
      })
      expect(res.items[0].value).toBeCloseTo(62.1371, 4)
    })

    it('converts temperatures, including negative values', async () => {
      const res = await handlers.eval({ text: '-40 c to f' })
      expect(res.items[0]).toMatchObject({ title: '= -40 °F', subtitle: '-40 °C → °F', value: -40 })
    })

    it('still evaluates plain math', async () => {
      const res = await handlers.eval({ text: '2 * (3 + 4)' })
      expect(res.items[0]).toMatchObject({ id: 'calc-result', value: 14 })
    })

    it('rejects injection attempts silently', async () => {
      const res = await handlers.eval({ text: 'process.exit(0)' })
      expect(res.items).toHaveLength(0)
    })
  })

  describe('currency conversion', () => {
    const frankfurter = {
      amount: 1,
      base: 'EUR',
      date: '2026-11-23',
      rates: { USD: 1.0939, TRY: 55.3405, JPY: 174.01, CNY: 7.2905 },
    }

    const setup = (locale = 'en') => {
      const { core, handlers } = createMockCore({ i18n: { locale } })
      register(core)
      return {
        core: core as any,
        handlers: handlers as Record<string, (payload?: any) => Promise<any>>,
      }
    }

    afterEach(() => vi.restoreAllMocks())

    it('converts with the locale format, the rate, the source and the date', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(frankfurter), { status: 200 })
      )
      const { handlers } = setup()
      const res = await handlers.eval({ text: '100 usd to try' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'currency-result',
        title: '= 5,059.01 TRY',
        subtitle: '1 USD = 50.5901 TRY · ECB, 23 Nov',
        value: 5059.01,
      })
    })

    it('formats Turkish amounts and reads Turkish queries', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(frankfurter), { status: 200 })
      )
      const { handlers } = setup('tr')
      const res = await handlers.eval({ text: '100 dolar kaç tl' })
      expect(res.items[0]).toMatchObject({ title: '= 5.059,01 TRY', value: 5059.01 })
    })

    it('offers the alternative reading of an ambiguous symbol as an extra row', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(frankfurter), { status: 200 })
      )
      const { handlers } = setup('en')
      const res = await handlers.eval({ text: '1000 ¥ to usd' })
      expect(res.items.map((i: any) => i.title)).toEqual(['= 6.29 USD', '= 150.04 USD'])
      expect(res.items[1].subtitle).toMatch(/^1 CNY = /)
    })

    it('marks cached rates as offline when no source answers', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
      const { core, handlers } = setup()
      core.storage.read.mockResolvedValue({
        ecb: {
          source: 'ecb',
          base: 'EUR',
          date: '2026-11-21',
          fetchedAt: 0,
          rates: frankfurter.rates,
        },
      })
      const res = await handlers.eval({ text: 'usd try' })
      expect(res.items[0].subtitle).toBe('1 USD = 50.5901 TRY · ECB, 21 Nov, offline')
    })

    it('shows a "rates unavailable" row with nothing to copy when there is no rate', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
      const { handlers } = setup()
      const res = await handlers.eval({ text: '100 usd to try' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'currency-unavailable',
        title: 'Exchange rates unavailable',
      })
      expect(res.items[0].value).toBeUndefined()
    })

    it('attributes ExchangeRate-API when it supplied the rate', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation((input) =>
        String(input).includes('frankfurter')
          ? Promise.reject(new TypeError('fetch failed'))
          : Promise.resolve(
              new Response(
                JSON.stringify({
                  result: 'success',
                  base_code: 'USD',
                  time_last_update_unix: Date.UTC(2026, 10, 24) / 1000,
                  rates: { USD: 1, AED: 3.6725 },
                }),
                { status: 200 }
              )
            )
      )
      const { handlers } = setup()
      const res = await handlers.eval({ text: '10 usd to aed' })
      expect(res.items[0]).toMatchObject({
        title: '= 36.73 AED',
        subtitle: '1 USD = 3.6725 AED · Rates by ExchangeRate-API (exchangerate-api.com), 24 Nov',
      })
    })

    it('keeps unit conversions ahead of currencies', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const { handlers } = setup()
      const res = await handlers.eval({ text: '1 gb to mb' })
      expect(res.items[0].id).toBe('unit-result')
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })
})
