/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register, readConfig, DEFAULT_CONFIG } from '../backend.ts'
import { toolAnswer } from './helpers.ts'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
const settingsSchema = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))

function mockSettings(values: Record<string, unknown>) {
  return vi.fn(async (key: string) => (key in values ? values[key] : null))
}

describe('ai-orchestrator backend', () => {
  let spawn: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    spawn = vi.fn(() => ({ onData: vi.fn(), onClose: vi.fn(), kill: vi.fn() }))
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function setup(settings: Record<string, unknown> = {}) {
    const mock = createMockCore({
      shell: { spawn },
      settings: { read: mockSettings(settings), write: vi.fn() },
    })
    register(mock.core)
    return mock
  }

  it('registers as an orchestrator and as a (silent) provider', () => {
    const { core } = setup()
    expect(core.registry.registerOrchestrator).toHaveBeenCalledOnce()
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'ai-orchestrator' })
  })

  it('exposes exactly the public channels the manifest declares', () => {
    const { publicChannels } = setup()
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    expect(manifest.capabilities.callable).toBe(true)
    expect(manifest.providerGlance).toBe(true)
    expect(manifest.providerType).toBe('result')
    expect(manifest.capabilities.caller).toBe(true)
    expect(manifest.permissions).toEqual(expect.arrayContaining(['network', 'shell']))
  })

  it('eval answers at once with no items and starts loading the model', async () => {
    const { handlers } = setup()
    expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
    await vi.advanceTimersByTimeAsync(10)
    expect(spawn).toHaveBeenCalledOnce()
    expect(spawn.mock.calls[0][0]).toBe('sh')
  })

  it('eval on every keystroke does not spawn a second server', async () => {
    const { handlers } = setup()
    for (const text of ['f', 'fi', 'fir', 'firefox']) await handlers.eval({ text })
    await vi.advanceTimersByTimeAsync(10)
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('eval on a typed sentence shows the routed provider result as a card', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).endsWith('/health')) return new Response('{}', { status: 200 })
      return toolAnswer('calculate', { expression: '8*84' })
    })
    const { core, handlers } = setup()
    vi.mocked(core.extensions.invoke).mockImplementation(async (_id, _ch, payload) => ({
      success: true,
      data: {
        items:
          (payload as { text: string }).text === '8*84'
            ? [{ id: 'calc-result', title: '= 672', value: 672 }]
            : [],
      },
    }))
    const res = (await handlers.eval({ text: '8 kere 84 kaç eder' })) as { items: unknown[] }
    expect(core.extensions.invoke).toHaveBeenCalledWith('com.nuxy.calculator', 'eval', {
      text: '8*84',
    })
    expect(res.items).toEqual([
      expect.objectContaining({
        title: '= 672',
        providerId: 'com.nuxy.calculator',
        display: 'card',
      }),
    ])
  })

  it('route reuses the answer the typing suggestion already got', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (url) => {
      if (String(url).endsWith('/health')) return new Response('{}', { status: 200 })
      return toolAnswer('weather', { location: 'Ankara' })
    })
    const { core, handlers } = setup()
    vi.mocked(core.extensions.invoke).mockResolvedValue({ success: true, data: { items: [] } })
    await handlers.eval({ text: 'ankara hava nasıl' })
    const chatCalls = () =>
      vi.mocked(globalThis.fetch).mock.calls.filter((c) => String(c[0]).includes('/chat/'))
    expect(chatCalls()).toHaveLength(1)
    expect(await handlers.route({ text: 'ankara hava nasıl' })).toEqual({
      ok: true,
      data: { query: 'hava Ankara', tool: 'weather' },
    })
    expect(chatCalls()).toHaveLength(1)
  })

  it('route validates its payload', async () => {
    const { handlers } = setup()
    expect(await handlers.route({})).toEqual({ ok: false, error: 'Empty query' })
    expect(await handlers.route(null)).toEqual({ ok: false, error: 'Empty query' })
  })

  it('status is private and reports the server state', async () => {
    const { handlers, publicChannels } = setup()
    expect(publicChannels.has('status')).toBe(false)
    expect(await handlers.status()).toMatchObject({ state: 'stopped' })
  })

  it('declares a settings field for every config key it reads', () => {
    const keys = settingsSchema.fields.map((f: { key: string }) => f.key)
    expect(keys).toEqual(['model', 'idleMinutes', 'fallback', 'port', 'binary', 'serverUrl'])
  })
})

describe('readConfig', () => {
  it('uses the defaults when nothing is set', async () => {
    const { core } = createMockCore({ settings: { read: mockSettings({}) } })
    expect(await readConfig(core)).toEqual(DEFAULT_CONFIG)
    expect(DEFAULT_CONFIG).toMatchObject({
      model: 'Qwen/Qwen3-1.7B-GGUF:Q8_0',
      idleMs: 5 * 60_000,
      fallback: 'none',
    })
  })

  it('reads and validates every setting', async () => {
    const { core } = createMockCore({
      settings: {
        read: mockSettings({
          model: ' /models/x.gguf ',
          idleMinutes: '15',
          fallback: 'ollama',
          port: '8099',
          binary: '/opt/llama/llama-server',
          serverUrl: 'http://127.0.0.1:8080',
        }),
      },
    })
    expect(await readConfig(core)).toEqual({
      model: '/models/x.gguf',
      idleMs: 15 * 60_000,
      fallback: 'ollama',
      port: 8099,
      binary: '/opt/llama/llama-server',
      serverUrl: 'http://127.0.0.1:8080',
    })
  })

  it('falls back to defaults for invalid values', async () => {
    const { core } = createMockCore({
      settings: {
        read: mockSettings({
          idleMinutes: 'soon',
          fallback: 'magic',
          port: '99999',
          model: '   ',
          serverUrl: 'ftp://x',
        }),
      },
    })
    expect(await readConfig(core)).toEqual(DEFAULT_CONFIG)
  })
})
