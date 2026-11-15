/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const state = vi.hoisted(() => ({
  caps: {} as Record<string, string[]>,
  visionModels: [] as string[],
}))

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string, payload?: any) => {
        if (channel === 'getConfig') {
          return {
            success: true,
            data: { host: 'http://localhost:11434', model: 'llama3', thinkingColor: 'light' },
          }
        }
        if (channel === 'history:load') return { success: true, data: [] }
        if (channel === 'models') return { success: true, data: ['llama3', 'gemma4:e4b'] }
        if (channel === 'image:read') return { success: true, data: 'QkFTRTY0' }
        if (channel === 'capabilities')
          return { success: true, data: state.caps[payload.model] ?? [] }
        if (channel === 'visionModels') return { success: true, data: state.visionModels }
        return { success: true, data: undefined }
      }),
    },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions } from '@nuxyorg/core'
import type { QueryAttachment } from '@nuxyorg/core'
import { OllamaController } from '../controller.ts'

const SHA = '7b'.repeat(20)
const IMAGE: QueryAttachment = {
  kind: 'image',
  path: `/home/u/.cache/nuxy/attachments/${SHA}.png`,
  mime: 'image/png',
  width: 10,
  height: 10,
  size: 3,
  sha1: SHA,
}

function streamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  let i = 0
  return {
    ok: true,
    status: 200,
    text: () => Promise.resolve(''),
    body: {
      getReader: () => ({
        read: () =>
          i >= chunks.length
            ? Promise.resolve({ done: true, value: undefined })
            : Promise.resolve({ done: false, value: encoder.encode(chunks[i++] + '\n') }),
      }),
    },
  } as unknown as Response
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): any {
  const [, init] = fetchMock.mock.calls[call] as [string, { body: string }]
  return JSON.parse(init.body)
}

describe('OllamaController vision', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let controller: OllamaController

  beforeEach(() => {
    state.caps = { 'gemma4:e4b': ['completion', 'vision'], llama3: ['completion'] }
    state.visionModels = ['gemma4:e4b']
    fetchMock = vi
      .fn()
      .mockImplementation(async () =>
        streamResponse([JSON.stringify({ message: { content: 'A cat' } })])
      )
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    controller?.disconnect()
    vi.unstubAllGlobals()
  })

  it('keeps the image pending (thumbnail) and sends it with the first message', async () => {
    state.caps.llama3 = ['completion', 'vision']
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([IMAGE])
    await settle()
    expect(controller.state.pendingImages).toEqual([IMAGE])
    expect(fetchMock).not.toHaveBeenCalled()

    await controller.handleSend('what is this')
    const body = sentBody(fetchMock)
    expect(body.messages).toEqual([{ role: 'user', content: 'what is this', images: ['QkFTRTY0'] }])
    expect(controller.state.messages[0]).toMatchObject({
      role: 'user',
      thumbs: [`nuxy-ext://attachments/${SHA}.png`],
    })
    expect(controller.state.pendingImages).toEqual([])

    await controller.handleSend('and the color?')
    expect(sentBody(fetchMock, 1).messages.at(-1)).toEqual({
      role: 'user',
      content: 'and the color?',
    })
  })

  it('auto-submits when the omnibar had text', async () => {
    state.caps.llama3 = ['completion', 'vision']
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setQuery('describe it')
    controller.setAttachments([IMAGE], { handoff: true })
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentBody(fetchMock).messages[0]).toMatchObject({
      content: 'describe it',
      images: ['QkFTRTY0'],
    })
  })

  it('an image pasted inside the chat waits for Enter even with text typed', async () => {
    state.caps.llama3 = ['completion', 'vision']
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([], { handoff: true })
    controller.setQuery('describe it')
    controller.setAttachments([IMAGE])
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(controller.state.pendingImages).toEqual([IMAGE])
  })

  it('does not auto-submit without text', async () => {
    state.caps.llama3 = ['completion', 'vision']
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([IMAGE])
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('alerts and offers vision models when the current model cannot see images', async () => {
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setQuery('describe it')
    controller.setAttachments([IMAGE], { handoff: true })
    await settle()
    expect(controller.state.visionAlert).toBe(true)
    expect(controller.state.visionModels).toEqual(['gemma4:e4b'])
    expect(fetchMock).not.toHaveBeenCalled()

    const pick = flattenShellActions(controller.getKeyActions()).find(
      (a) => a.id === 'ollama-vision-pick' && (a.activeOn ? a.activeOn() : true)
    )!
    expect(pick.key).toBe('Enter')
    pick.handler!()
    await settle()
    expect(controller.state.visionAlert).toBe(false)
    expect(controller.state.visionModel).toBe('gemma4:e4b')
    // The pending auto-submit runs with the picked model, without persisting it.
    expect(sentBody(fetchMock).model).toBe('gemma4:e4b')
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    expect(
      invoke.mock.calls.some((c) => c[1] === 'configure' && c[2]?.model === 'gemma4:e4b')
    ).toBe(false)
  })

  it('blocks sending images to a non-vision model', async () => {
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([IMAGE])
    await settle()
    await controller.handleSend('hi')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('Esc in the alert drops the image and keeps chatting', async () => {
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([IMAGE])
    await settle()
    const esc = flattenShellActions(controller.getKeyActions()).find(
      (a) => a.id === 'ollama-vision-dismiss'
    )!
    expect(esc.activeOn!()).toBe(true)
    esc.handler!()
    expect(controller.state.pendingImages).toEqual([])
    expect(controller.state.visionAlert).toBe(false)
  })

  it('history is saved without base64 images', async () => {
    state.caps.llama3 = ['completion', 'vision']
    controller = new OllamaController(() => {})
    controller.connect()
    controller.setAttachments([IMAGE])
    await settle()
    await controller.handleSend('q')
    await settle()
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const save = invoke.mock.calls.filter((c) => c[1] === 'history:save').at(-1)!
    expect(save[2].messages[0].images).toBeUndefined()
    expect(save[2].messages[0].thumbs).toEqual([`nuxy-ext://attachments/${SHA}.png`])
  })

  it('an ask deeplink puts the text into the omnibar', () => {
    controller = new OllamaController(() => {})
    controller.connect()
    controller.handleCommittedQuery('ask?q=Hello+world%0A%0Amore')
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: 'Hello world\n\nmore',
    })
  })
})
