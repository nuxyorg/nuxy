/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import manifest from '../manifest.json'

const SHA = '9a'.repeat(20)
const PATH = `/home/user/.cache/nuxy/attachments/${SHA}.png`
const IMAGE = {
  kind: 'image',
  path: PATH,
  mime: 'image/png',
  width: 1,
  height: 1,
  size: 3,
  sha1: SHA,
}

function json(body: unknown, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    text: async () => '',
  })
}

async function setup() {
  const mock = createMockCore()
  ;(mock.core as any).i18n.t = vi.fn((key: string, vars?: Record<string, unknown>) =>
    vars ? `${key} ${JSON.stringify(vars)}` : key
  )
  await register(mock.core)
  return mock as {
    core: any
    handlers: Record<string, (p?: unknown) => Promise<any>>
    publicChannels: Set<string>
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ollama vision backend', () => {
  it('manifest accepts images, may read files and exposes eval/openWithQuery', () => {
    expect(manifest.providerAccepts).toEqual(['image'])
    expect(manifest.permissions).toContain('fs')
    expect(manifest.ipc.public).toEqual(expect.arrayContaining(['eval', 'openWithQuery', 'models']))
  })

  it('eval offers "Ask AI about this image" even with empty text', async () => {
    const { handlers } = await setup()
    const { items } = await handlers.eval({ text: '', attachments: [IMAGE] })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'com.nuxy.ollama',
      title: 'provider.askImage',
      execute: { channel: 'openWithQuery', payload: { text: '' } },
    })
  })

  it('eval keeps the typed question for an image', async () => {
    const { handlers } = await setup()
    const { items } = await handlers.eval({ text: 'what is this', attachments: [IMAGE] })
    expect(items[0].execute.payload).toEqual({ text: 'what is this' })
    expect(items[0].subtitle).toContain('what is this')
  })

  it('image:read returns base64 of an attachment only', async () => {
    const { core, handlers } = await setup()
    core.fs.readFileBinary.mockResolvedValue(new Uint8Array([1, 2, 3]))
    expect(await handlers['image:read']({ path: PATH })).toBe('AQID')
    await expect(handlers['image:read']({ path: '/etc/passwd' })).rejects.toThrow()
  })

  it('capabilities reads /api/show', async () => {
    const { handlers } = await setup()
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockReturnValue(json({ capabilities: ['completion', 'vision'] }) as ReturnType<typeof fetch>)
    expect(await handlers.capabilities({ model: 'gemma4:e4b' })).toEqual(['completion', 'vision'])
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://localhost:11434/api/show')
    expect(JSON.parse(init.body as string)).toEqual({ model: 'gemma4:e4b' })
  })

  it('capabilities is empty when the server fails', async () => {
    const { handlers } = await setup()
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('down'))
    expect(await handlers.capabilities({ model: 'x' })).toEqual([])
  })

  it('visionModels filters /api/tags by /api/show capabilities', async () => {
    const { handlers } = await setup()
    vi.spyOn(global, 'fetch').mockImplementation(((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/tags')) {
        // Captured shape: /api/tags does not report "vision" for gemma4.
        return json({
          models: [
            { name: 'gemma4:e4b', capabilities: ['completion', 'tools', 'thinking'] },
            { name: 'llama3' },
          ],
        })
      }
      const model = JSON.parse(String(init?.body)).model
      return json({
        capabilities: model === 'gemma4:e4b' ? ['completion', 'vision'] : ['completion'],
      })
    }) as typeof fetch)
    expect(await handlers.visionModels()).toEqual(['gemma4:e4b'])
  })
})
