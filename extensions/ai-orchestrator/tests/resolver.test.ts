/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi } from 'vitest'
import { Resolver } from '../utils/resolver.ts'
import { textAnswer, toolAnswer } from './helpers.ts'

const OPTS = { readyTimeoutMs: 1000, chatTimeoutMs: 1000 }

function setup(answer: (init: RequestInit) => Promise<Response>) {
  const server = {
    ensureReady: vi.fn().mockResolvedValue('http://127.0.0.1:39281'),
    reportUnreachable: vi.fn(),
  }
  const fetch = vi.fn((_url: string, init: RequestInit) => answer(init))
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { resolver: new Resolver({ server, fetch, log }), server, fetch }
}

describe('Resolver', () => {
  it('resolves a tool call into a tool + provider query', async () => {
    const { resolver, fetch } = setup(async () => toolAnswer('calculate', { expression: '8*84' }))
    expect(await resolver.resolve('8 kere 84 kaç eder?', OPTS)).toEqual({
      tool: 'calculate',
      query: '8*84',
    })
    const body = JSON.parse(String(fetch.mock.calls[0]![1].body))
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: '8 kere 84 kaç eder?' })
  })

  it('sends spelled-out numbers to the model as digits', async () => {
    const { resolver, fetch } = setup(async () => toolAnswer('calculate', { expression: '7*15' }))
    expect(await resolver.resolve('yedi kere on beş', OPTS)).toEqual({
      tool: 'calculate',
      query: '7*15',
    })
    const body = JSON.parse(String(fetch.mock.calls[0]![1].body))
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: '7 kere 15' })
  })

  it('caches answers per text, so Enter after typing does not ask again', async () => {
    const { resolver, fetch } = setup(async () => toolAnswer('weather', { location: 'Ankara' }))
    await resolver.resolve('ankara hava nasıl', OPTS)
    await resolver.resolve('  ankara hava nasıl ', OPTS)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('caches "no tool" too', async () => {
    const { resolver, fetch } = setup(async () => textAnswer('Selam!'))
    expect(await resolver.resolve('selam naber', OPTS)).toBeNull()
    expect(await resolver.resolve('selam naber', OPTS)).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('shares one request when the same text is asked twice at once', async () => {
    const { resolver, fetch } = setup(async () => toolAnswer('weather', { location: 'Ankara' }))
    const [a, b] = await Promise.all([
      resolver.resolve('ankara hava', { ...OPTS, supersede: true }),
      resolver.resolve('ankara hava', OPTS),
    ])
    expect(a).toEqual(b)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('a superseding request aborts the previous one still running', async () => {
    const signals: AbortSignal[] = []
    const { resolver } = setup(
      (init) =>
        new Promise<Response>((resolve, reject) => {
          signals.push(init.signal!)
          init.signal!.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          )
          if (signals.length === 2) resolve(toolAnswer('calculate', { expression: '8*84' }))
        })
    )
    const first = resolver.resolve('8 kere', { ...OPTS, supersede: true })
    const firstSettled = expect(first).rejects.toThrow()
    await Promise.resolve()
    await Promise.resolve()
    const second = resolver.resolve('8 kere 84', { ...OPTS, supersede: true })
    await firstSettled
    expect(signals[0].aborted).toBe(true)
    await expect(second).resolves.toEqual({ tool: 'calculate', query: '8*84' })
  })

  it('does not route to the very text the user typed', async () => {
    const { resolver } = setup(async () => toolAnswer('calculate', { expression: '2+2' }))
    expect(await resolver.resolve('2+2', OPTS)).toBeNull()
  })

  it('treats unknown tools, bad arguments and malformed calls (HTTP 500) as no tool', async () => {
    expect(
      await setup(async () => toolAnswer('launch_rockets', {})).resolver.resolve('a b', OPTS)
    ).toBeNull()
    expect(
      await setup(async () => toolAnswer('calculate', { expression: 'sqrt(2)' })).resolver.resolve(
        'kök iki',
        OPTS
      )
    ).toBeNull()
    const broken = setup(
      async () =>
        new Response(JSON.stringify({ error: { message: 'does not match' } }), { status: 500 })
    )
    expect(await broken.resolver.resolve('merhaba dünya', OPTS)).toBeNull()
    expect(broken.server.reportUnreachable).not.toHaveBeenCalled()
  })

  it('throws, without caching, when the server is unreachable', async () => {
    let fail = true
    const { resolver, server } = setup(async () => {
      if (fail) throw new TypeError('fetch failed')
      return toolAnswer('weather', { location: 'Paris' })
    })
    await expect(resolver.resolve('paris hava', OPTS)).rejects.toThrow('fetch failed')
    expect(server.reportUnreachable).toHaveBeenCalledOnce()
    fail = false
    expect(await resolver.resolve('paris hava', OPTS)).toEqual({
      tool: 'weather',
      query: 'hava Paris',
    })
  })

  it('throws the loading error while the model is not ready', async () => {
    const { resolver, server, fetch } = setup(async () => textAnswer('x'))
    server.ensureReady.mockRejectedValue(new Error('The model is still loading'))
    await expect(resolver.resolve('ankara hava', OPTS)).rejects.toThrow('still loading')
    expect(fetch).not.toHaveBeenCalled()
  })
})
