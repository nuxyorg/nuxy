/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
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
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { QueryAttachment, ShellAction } from '@nuxyorg/core'
import { ImageActionsController } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const SHA = 'ef'.repeat(20)
const IMAGE: QueryAttachment = {
  kind: 'image',
  path: `/home/u/.cache/nuxy/attachments/${SHA}.png`,
  mime: 'image/png',
  width: 800,
  height: 600,
  size: 2048,
  sha1: SHA,
}

let calls: Array<{ channel: string; payload: unknown }>
let ocrResponse: unknown

function find(c: ImageActionsController, id: string): ShellAction | undefined {
  return flattenShellActions(c.getKeyActions()).find((a) => a.id === id)
}

function active(a: ShellAction | undefined): boolean {
  return Boolean(a && (a.activeOn ? a.activeOn() : true))
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('ImageActionsController', () => {
  let controller: ImageActionsController

  beforeEach(() => {
    calls = []
    ocrResponse = {
      status: 'ok',
      text: 'a\n\nb\n\nc',
      paragraphs: ['First para', 'Second para', 'Third one'],
      langs: ['tur', 'eng'],
    }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'ocr') return { success: true, data: ocrResponse }
      if (channel === 'copy' || channel === 'save' || channel === 'lens') {
        return { success: true, data: { hide: true } }
      }
      return { success: true, data: undefined }
    })
    ;(window as any).UI = { toast: vi.fn() }
    ;(window.core as any).window = { hide: vi.fn() }
    ;(window.core as any).deeplink = { dispatch: vi.fn(async () => ({ ok: true })) }
    controller = new ImageActionsController(() => {})
    controller.connect()
  })

  afterEach(() => {
    controller.disconnect()
  })

  it('starts empty without an attachment', () => {
    expect(controller.state.attachment).toBeNull()
    expect(controller.state.status).toBe('idle')
    expect(calls.find((c) => c.channel === 'ocr')).toBeUndefined()
  })

  it('runs OCR when an image attachment arrives', async () => {
    controller.setAttachments([IMAGE])
    expect(controller.state.status).toBe('loading')
    await flush()
    expect(calls).toContainEqual({ channel: 'ocr', payload: { path: IMAGE.path } })
    expect(controller.state.status).toBe('ok')
    expect(controller.visible.map((v) => v.text)).toEqual([
      'First para',
      'Second para',
      'Third one',
    ])
  })

  it('does not rerun OCR for the same attachment', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    controller.setAttachments([{ ...IMAGE }])
    await flush()
    expect(calls.filter((c) => c.channel === 'ocr')).toHaveLength(1)
  })

  it('drops a stale OCR response', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementationOnce(
      () => new Promise((r) => (resolveFirst = r)) as Promise<unknown>
    )
    controller.setAttachments([IMAGE])
    controller.setAttachments([])
    resolveFirst({ success: true, data: ocrResponse })
    await flush()
    expect(controller.state.paragraphs).toEqual([])
    expect(controller.state.status).toBe('idle')
  })

  it('shows the missing-language state', async () => {
    ocrResponse = { status: 'missing', packages: ['tesseract-data-tur'] }
    controller.setAttachments([IMAGE])
    await flush()
    expect(controller.state.status).toBe('missing')
    expect(controller.state.packages).toEqual(['tesseract-data-tur'])
  })

  it('Enter copies all paragraphs', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    const enter = find(controller, 'image-actions-copy')!
    expect(enter.label).toBe('Copy all')
    await enter.handler!()
    await flush()
    expect(calls).toContainEqual({
      channel: 'copyText',
      payload: { text: 'First para\n\nSecond para\n\nThird one' },
    })
    expect((window as any).UI.toast).toHaveBeenCalled()
  })

  it('list focus rule: Space needs ArrowDown into the list; typing gives focus back', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    expect(controller.state.selectedIndex).toBe(-1)
    expect(active(find(controller, 'image-actions-toggle'))).toBe(false)
    flattenShellActions(controller.getKeyActions()).find((a) => a.key === 'ArrowDown')!.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    expect(active(find(controller, 'image-actions-toggle'))).toBe(true)
    controller.setQuery('x')
    expect(controller.state.selectedIndex).toBe(-1)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
    expect(active(find(controller, 'image-actions-toggle'))).toBe(false)
  })

  it('Ctrl+C copies like Enter (all, or the selected paragraphs)', async () => {
    const ctrlC = () =>
      flattenShellActions(controller.getKeyActions()).find(
        (a) => a.key === 'c' && (a.modifiers ?? []).join() === 'ctrl'
      )
    expect(active(ctrlC())).toBe(false) // no text yet
    controller.setAttachments([IMAGE])
    await flush()
    expect(active(ctrlC())).toBe(true)
    await ctrlC()!.handler!()
    await flush()
    expect(calls).toContainEqual({
      channel: 'copyText',
      payload: { text: 'First para\n\nSecond para\n\nThird one' },
    })
  })

  it('Space toggles paragraphs and Enter copies the selected ones in order', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    const toggle = () => find(controller, 'image-actions-toggle')!
    controller.store.setState({ query: 'x' }) // typed text: Space types, it does not toggle
    expect(active(toggle())).toBe(false)
    controller.store.setState({ query: '' })
    const down = flattenShellActions(controller.getKeyActions()).find((a) => a.key === 'ArrowDown')!
    down.handler!()
    down.handler!()
    expect(controller.state.selectedIndex).toBe(1)
    toggle().handler!()
    const up = flattenShellActions(controller.getKeyActions()).find((a) => a.key === 'ArrowUp')!
    up.handler!()
    toggle().handler!()
    expect(controller.state.checked).toEqual([1, 0])
    expect(controller.summary).toBe('3 paragraphs · 2 selected')
    const enter = find(controller, 'image-actions-copy')!
    expect(enter.label).toBe('Copy 2 paragraphs')
    await enter.handler!()
    await flush()
    expect(calls).toContainEqual({
      channel: 'copyText',
      payload: { text: 'First para\n\nSecond para' },
    })
  })

  it('Ctrl+A selects all and Esc clears', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    find(controller, 'image-actions-select-all')!.handler!()
    expect(controller.state.checked).toEqual([0, 1, 2])
    const esc = find(controller, 'image-actions-escape')!
    expect(active(esc)).toBe(true)
    esc.handler!()
    expect(controller.state.checked).toEqual([])
    expect(active(find(controller, 'image-actions-escape'))).toBe(false)
  })

  it('filters paragraphs by the query', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    controller.setQuery('second')
    expect(controller.visible.map((v) => v.index)).toEqual([1])
  })

  it('Ctrl+K "Ask AI about the text" hands the text to Ollama', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    const ask = find(controller, 'image-actions-ask-text')!
    expect(ask.showInMenu).toBe(true)
    await ask.handler!()
    const url = (window.core as any).deeplink.dispatch.mock.calls[0][0] as string
    const parsed = new URL(url)
    expect(parsed.protocol).toBe('nuxy:')
    expect(parsed.hostname).toBe('com.nuxy.ollama')
    expect(parsed.pathname).toBe('/ask')
    expect(parsed.searchParams.get('q')).toBe('First para\n\nSecond para\n\nThird one')
  })

  it('image menu actions call the backend and hide the window', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    await find(controller, 'image-actions-save')!.handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'save', payload: { path: IMAGE.path } })
    expect((window.core as any).window.hide).toHaveBeenCalled()
  })

  it('Ctrl+R runs OCR again', async () => {
    controller.setAttachments([IMAGE])
    await flush()
    find(controller, 'image-actions-refresh')!.handler!()
    await flush()
    expect(calls.filter((c) => c.channel === 'ocr')).toHaveLength(2)
  })
})
