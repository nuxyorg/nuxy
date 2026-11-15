// cspell:words AQIDBA
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { QueryAttachment } from '@nuxyorg/core'
import { ShellController } from '../controller.ts'
import { ATTACH_PATH_ITEM_ID } from '../utils/attachments.ts'

vi.hoisted(() => {
  ;(globalThis as any).window = {
    innerWidth: 1920,
    innerHeight: 1080,
    UI: { toast: vi.fn() },
    core: {
      ipc: { invoke: vi.fn() },
      shell: {
        registerShellActions: vi.fn(),
        refreshShellActions: vi.fn(),
        resetToolState: vi.fn(),
        setSearchPlaceholder: vi.fn(),
      },
      events: { on: vi.fn(() => () => {}) },
      deeplink: { dispatch: vi.fn() },
      window: { esc: vi.fn() },
    },
  }
  ;(globalThis as any).document = {
    documentElement: { style: { zoom: '' } },
    createTreeWalker: vi.fn(() => ({ nextNode: vi.fn() })),
  }
  ;(globalThis as any).requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0)
})

const IMAGE: QueryAttachment = {
  kind: 'image',
  path: '/c/' + 'a'.repeat(40) + '.png',
  mime: 'image/png',
  width: 640,
  height: 480,
  size: 100,
  sha1: 'a'.repeat(40),
}

const vision = {
  id: 'com.test.vision',
  manifest: {
    id: 'com.test.vision',
    name: 'Vision',
    version: '1',
    type: 'provider',
    providerAccepts: ['image'],
  },
}
const plain = {
  id: 'com.test.plain',
  manifest: { id: 'com.test.plain', name: 'Plain', version: '1', type: 'provider' },
}
const tool = {
  id: 'com.test.tool',
  manifest: { id: 'com.test.tool', name: 'Tool', version: '1', type: 'tool' },
}

const visionTool = {
  id: 'com.test.chat',
  manifest: {
    id: 'com.test.chat',
    name: 'Chat',
    version: '1',
    type: 'tool',
    providerAccepts: ['image'],
  },
}

const invoke = () => vi.mocked(window.core!.ipc.invoke)

function key(k: string): KeyboardEvent {
  return { key: k, preventDefault: vi.fn() } as unknown as KeyboardEvent
}

async function makeCtrlAsync() {
  const ctrl = makeCtrl()
  await vi.advanceTimersByTimeAsync(0)
  return ctrl
}

function makeCtrl() {
  const ctrl = new ShellController(() => {})
  ctrl.tools.setTools([tool, visionTool] as never[])
  ctrl.providers.setProviders([plain, vision] as never[])
  return ctrl
}

describe('ShellController attachments', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    invoke().mockReset()
    invoke().mockImplementation(async (extId: string, channel: string) => {
      if (extId === 'kernel' && channel === 'attachments:save')
        return { success: true, data: IMAGE }
      if (extId === 'kernel' && channel === 'getExtensionTranslations') {
        return {
          success: true,
          data: {
            locale: 'en',
            dir: 'ltr',
            translations: { 'attachments.placeholder': 'Ask about this image…' },
          },
        }
      }
      return { success: true, data: { items: [] } }
    })
    vi.mocked(window.UI!.toast as any).mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stores a pasted file via the kernel and adds the chip', async () => {
    const ctrl = makeCtrl()
    const file = {
      type: 'image/png',
      size: 4,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    } as unknown as Blob
    expect(await ctrl.attach({ file })).toBe(true)
    expect(invoke()).toHaveBeenCalledWith('kernel', 'attachments:save', {
      dataUrl: 'data:image/png;base64,AQIDBA==',
    })
    expect(ctrl.state.attachments).toEqual([IMAGE])
  })

  it('evaluates only accepting providers with { text, attachments } after attaching', async () => {
    const ctrl = makeCtrl()
    await ctrl.attach({ clipboard: true })
    invoke().mockClear()
    vi.advanceTimersByTime(100)
    const evals = invoke().mock.calls.filter((c) => c[1] === 'eval')
    expect(evals).toEqual([['com.test.vision', 'eval', { text: '', attachments: [IMAGE] }]])
  })

  it('hides the tool list while an attachment is present', async () => {
    const ctrl = makeCtrl()
    ctrl.handleQueryChange('tool')
    expect(ctrl.state.omnibarSections.some((s) => s.id === 'tools')).toBe(true)
    await ctrl.attach({ clipboard: true })
    expect(ctrl.state.omnibarSections.some((s) => s.id === 'tools')).toBe(false)
  })

  it('rejects a file over 20 MB without calling the kernel', async () => {
    const ctrl = makeCtrl()
    const file = { type: 'image/png', size: 21 * 1024 * 1024 } as unknown as Blob
    expect(await ctrl.attach({ file })).toBe(false)
    expect(invoke()).not.toHaveBeenCalledWith('kernel', 'attachments:save', expect.anything())
    expect(window.UI!.toast).toHaveBeenCalled()
  })

  it('is silent when the clipboard has no image', async () => {
    invoke().mockResolvedValue({ success: false, code: 'NO_IMAGE', error: 'none' })
    const ctrl = makeCtrl()
    expect(await ctrl.attach({ clipboard: true })).toBe(false)
    expect(window.UI!.toast).not.toHaveBeenCalled()
    expect(ctrl.state.attachments).toEqual([])
  })

  it('shows an error toast when the kernel rejects the image', async () => {
    invoke().mockResolvedValue({ success: false, code: 'UNSUPPORTED_IMAGE', error: 'x' })
    const ctrl = makeCtrl()
    expect(await ctrl.attach({ path: '/tmp/x.png' })).toBe(false)
    expect(window.UI!.toast).toHaveBeenCalledWith(expect.any(String), { type: 'error' })
  })

  it('does not attach while a tool is active', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.tool')
    expect(await ctrl.attach({ clipboard: true })).toBe(false)
    expect(invoke()).not.toHaveBeenCalledWith('kernel', 'attachments:save', expect.anything())
  })

  it('attaches while a tool that accepts images is active and hands it over', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.chat')
    expect(await ctrl.attach({ clipboard: true })).toBe(true)
    expect(ctrl.state.attachments).toEqual([IMAGE])
    expect(ctrl.toolAttachments).toEqual([IMAGE])
  })

  it('drops the attachment when the tool changes while saving', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.chat')
    const pending = ctrl.attach({ clipboard: true })
    ctrl.returnToShell()
    expect(await pending).toBe(false)
    expect(ctrl.state.attachments).toEqual([])
  })

  it('"Use as attachment" row attaches the typed path and clears the text', async () => {
    const ctrl = makeCtrl()
    ctrl.handleQueryChange('~/Pictures/cat.png')
    const item = ctrl.state.navigableResults.find((r) => r.id === ATTACH_PATH_ITEM_ID)
    expect(item).toBeDefined()
    await ctrl.handleItemClick(item!)
    expect(invoke()).toHaveBeenCalledWith('kernel', 'attachments:save', {
      path: '~/Pictures/cat.png',
    })
    expect(ctrl.state.attachments).toEqual([IMAGE])
    expect(ctrl.state.savedQuery).toBe('')
  })

  describe('chip keys', () => {
    it('Backspace on empty text selects the chip, a second Backspace removes it', async () => {
      const ctrl = makeCtrl()
      await ctrl.attach({ clipboard: true })
      const first = key('Backspace')
      ctrl.handleOmniKeyDown(first)
      expect(first.preventDefault).toHaveBeenCalled()
      expect(ctrl.state.attachmentSelected).toBe(true)
      expect(ctrl.state.attachments).toHaveLength(1)

      ctrl.handleOmniKeyDown(key('Backspace'))
      expect(ctrl.state.attachments).toHaveLength(0)
      expect(ctrl.state.attachmentSelected).toBe(false)
    })

    it('a held Backspace (key repeat) does not select or remove the chip', async () => {
      const ctrl = await makeCtrlAsync()
      await ctrl.attach({ clipboard: true })
      const held = { key: 'Backspace', repeat: true, preventDefault: vi.fn() }
      ctrl.handleOmniKeyDown(held as unknown as KeyboardEvent)
      ctrl.handleOmniKeyDown(held as unknown as KeyboardEvent)
      expect(ctrl.state.attachmentSelected).toBe(false)
      expect(ctrl.state.attachments).toEqual([IMAGE])
    })

    it('Backspace with text edits the text and leaves the chip alone', async () => {
      const ctrl = makeCtrl()
      await ctrl.attach({ clipboard: true })
      ctrl.handleQueryChange('abc')
      const e = key('Backspace')
      ctrl.handleOmniKeyDown(e)
      expect(e.preventDefault).not.toHaveBeenCalled()
      expect(ctrl.state.attachmentSelected).toBe(false)
    })

    it('any other key deselects the chip', async () => {
      const ctrl = makeCtrl()
      await ctrl.attach({ clipboard: true })
      ctrl.handleOmniKeyDown(key('Backspace'))
      ctrl.handleOmniKeyDown(key('a'))
      expect(ctrl.state.attachmentSelected).toBe(false)
      expect(ctrl.state.attachments).toHaveLength(1)
    })

    it('Esc clears the text first, then the chip, then hides', async () => {
      const ctrl = makeCtrl()
      await ctrl.attach({ clipboard: true })
      ctrl.handleQueryChange('describe')
      const esc = vi.mocked(window.core!.window!.esc)
      esc.mockClear()

      ctrl.handleEscape()
      expect(ctrl.state.savedQuery).toBe('')
      expect(ctrl.state.attachments).toHaveLength(1)
      expect(esc).not.toHaveBeenCalled()

      ctrl.handleEscape()
      expect(ctrl.state.attachments).toHaveLength(0)
      expect(esc).not.toHaveBeenCalled()

      ctrl.handleEscape()
      expect(esc).toHaveBeenCalledTimes(1)
    })
  })

  describe('openTool handoff', () => {
    it('hands the attachments to the tool and clears them when returning to the shell', async () => {
      const ctrl = makeCtrl()
      expect(ctrl.toolAttachments).toEqual([])
      await ctrl.attach({ clipboard: true })
      expect(ctrl.toolAttachments).toEqual([])
      ctrl.openTool('com.test.tool')
      expect(ctrl.toolAttachments).toEqual([IMAGE])
      ctrl.returnToShell()
      expect(ctrl.toolAttachments).toEqual([])
      expect(ctrl.state.attachments).toEqual([])
    })
  })

  it('uses the attachment placeholder while a chip is present', async () => {
    const ctrl = await makeCtrlAsync()
    const before = ctrl.resolveOmniBarPlaceholder()
    await ctrl.attach({ clipboard: true })
    expect(ctrl.resolveOmniBarPlaceholder()).toBe('Ask about this image…')
    expect(before).not.toBe('Ask about this image…')
  })

  describe('paste and drop', () => {
    const transfer = (data: Record<string, string>, files: unknown[] = [], types?: string[]) => ({
      items: [],
      files,
      types: types ?? Object.keys(data),
      getData: (t: string) => data[t] ?? '',
    })

    it('a text paste is left alone', () => {
      const ctrl = makeCtrl()
      const e = { clipboardData: transfer({ 'text/plain': 'hi' }), preventDefault: vi.fn() }
      ctrl.handlePaste(e as unknown as ClipboardEvent)
      expect(e.preventDefault).not.toHaveBeenCalled()
      expect(invoke()).not.toHaveBeenCalledWith('kernel', 'attachments:save', expect.anything())
    })

    it('an image paste prevents the text paste and attaches', async () => {
      const ctrl = makeCtrl()
      const e = {
        clipboardData: transfer({
          'text/uri-list': 'file:///tmp/a.png',
          'text/plain': '/tmp/a.png',
        }),
        preventDefault: vi.fn(),
      }
      ctrl.handlePaste(e as unknown as ClipboardEvent)
      expect(e.preventDefault).toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(0)
      expect(invoke()).toHaveBeenCalledWith('kernel', 'attachments:save', { path: '/tmp/a.png' })
      expect(ctrl.state.attachments).toEqual([IMAGE])
    })

    it('a paste without text falls back to the kernel clipboard', () => {
      const ctrl = makeCtrl()
      const e = { clipboardData: transfer({}), preventDefault: vi.fn() }
      ctrl.handlePaste(e as unknown as ClipboardEvent)
      expect(e.preventDefault).toHaveBeenCalled()
      expect(invoke()).toHaveBeenCalledWith('kernel', 'attachments:save', { clipboard: true })
    })

    it('paste is ignored while a tool is active', () => {
      const ctrl = makeCtrl()
      ctrl.openTool('com.test.tool')
      const e = { clipboardData: transfer({}), preventDefault: vi.fn() }
      ctrl.handlePaste(e as unknown as ClipboardEvent)
      expect(e.preventDefault).not.toHaveBeenCalled()
    })

    it('paste attaches while a tool that accepts images is active', async () => {
      const ctrl = makeCtrl()
      ctrl.openTool('com.test.chat')
      const e = { clipboardData: transfer({}), preventDefault: vi.fn() }
      ctrl.handlePaste(e as unknown as ClipboardEvent)
      expect(e.preventDefault).toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(0)
      expect(ctrl.toolAttachments).toEqual([IMAGE])
    })

    it('dragover accepts files, drop attaches an image file', async () => {
      const ctrl = makeCtrl()
      const dataTransfer = {
        ...transfer({ 'text/uri-list': 'file:///tmp/b.jpg' }, [], ['Files', 'text/uri-list']),
        dropEffect: 'none',
      }
      const over = { dataTransfer, preventDefault: vi.fn() }
      ctrl.handleDragOver(over as unknown as DragEvent)
      expect(over.preventDefault).toHaveBeenCalled()
      expect(dataTransfer.dropEffect).toBe('copy')

      const drop = { dataTransfer, preventDefault: vi.fn() }
      ctrl.handleDrop(drop as unknown as DragEvent)
      expect(drop.preventDefault).toHaveBeenCalled()
      expect(invoke()).toHaveBeenCalledWith('kernel', 'attachments:save', { path: '/tmp/b.jpg' })
    })
  })
})
