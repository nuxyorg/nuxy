import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) => {
        if (channel === 'getExtensionTranslations') {
          return {
            success: true,
            data: { locale: 'en', dir: 'ltr', translations: { 'empty.hint': 'Ask anything' } },
          }
        }
        if (channel === 'getConfig') {
          return {
            success: true,
            data: { host: 'http://localhost:11434', model: 'llama3', thinkingColor: 'light' },
          }
        }
        return { success: true, data: [] }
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
  const mock = (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
  // Keep interpolated values too, so nested templates can be inspected.
  mock.html = (strings: TemplateStringsArray, ...values: unknown[]) =>
    Object.assign([...strings], { interpolated: values })
  return mock
})

/** Joins a mocked template (and nested templates / template arrays) into markup. */
function flatten(v: unknown): string {
  if (!Array.isArray(v)) return ''
  const values = (v as unknown as { interpolated?: unknown[] }).interpolated
  if (!values) return v.map(flatten).join('')
  return v.map((s, i) => `${s}${i < values.length ? flatten(values[i]) : ''}`).join('')
}

import { resolveToolElementTag } from '@nuxyorg/core'
import ollamaManifest from '../manifest.json'

describe('ollama tool element manifest', () => {
  it('declares nuxy-tool-ollama tag', () => {
    expect(resolveToolElementTag(ollamaManifest as any)).toBe('nuxy-tool-ollama')
  })
})

describe('nuxy-tool-ollama element', () => {
  beforeEach(async () => {
    vi.resetModules()
    customElements.registry.clear()
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  it('registers custom element on import', () => {
    expect(customElements.get('nuxy-tool-ollama')).toBeDefined()
  })

  it('forwards query property to controller on updates', async () => {
    const Ctor = customElements.get('nuxy-tool-ollama')!
    const el = new Ctor() as any

    el.connectedCallback()
    el.extensionId = 'com.nuxy.ollama'
    el.query = 'explain recursion'
    el.committedQuery = 'explain recursion please'
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(el.query).toBe('explain recursion')
    expect(el.committedQuery).toBe('explain recursion please')
    expect(el.extensionId).toBe('com.nuxy.ollama')
    expect(window.core.shell!.registerShellActions).toHaveBeenCalled()
  })

  it('cleans up on disconnect', () => {
    const Ctor = customElements.get('nuxy-tool-ollama')!
    const el = new Ctor() as any
    el.connectedCallback()
    el.disconnectedCallback()
    expect(window.core.shell!.registerShellActions).toHaveBeenCalledWith(null)
  })

  it('hands attachments set before connecting to the controller', () => {
    const Ctor = customElements.get('nuxy-tool-ollama')!
    const el = new Ctor() as any
    const sha = '3c'.repeat(20)
    const image = {
      kind: 'image',
      path: `/home/u/.cache/nuxy/attachments/${sha}.png`,
      mime: 'image/png',
      width: 1,
      height: 1,
      size: 1,
      sha1: sha,
    }
    el.attachments = [image]
    el.connectedCallback()
    expect(el.attachments).toEqual([image])
    expect(el.controller.state.pendingImages).toEqual([image])
    el.disconnectedCallback()
  })

  it('an ask deeplink committedQuery fills the omnibar', () => {
    const Ctor = customElements.get('nuxy-tool-ollama')!
    const el = new Ctor() as any
    el.connectedCallback()
    el.committedQuery = 'ask?q=OCR%20text'
    expect(window.core.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: 'OCR text',
    })
    el.disconnectedCallback()
  })
})

describe('nuxy-tool-ollama messages', () => {
  beforeEach(async () => {
    vi.resetModules()
    customElements.registry.clear()
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  const mountWith = (messages: Array<{ role: string; content: string }>, loading = false) => {
    const Ctor = customElements.get('nuxy-tool-ollama')!
    const el = new Ctor() as any
    el.controller = {
      t: { t: (key: string) => key },
      state: { messages, loading, error: null, queuedMessage: null, pendingImages: [] },
      canRetry: !loading,
      handleCopyLastMessage: vi.fn(),
      handleRetry: vi.fn(),
    }
    el.renderVisionAlert = () => null
    el.renderPendingImages = () => null
    return el
  }
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

  it('shows the Ctrl+C / Ctrl+R shortcut chips only on the last assistant message', () => {
    const el = mountWith([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'first' },
      { role: 'user', content: 'again' },
      { role: 'assistant', content: 'second' },
    ])
    const markup = flatten(el.render())
    expect(count(markup, 'slot="actions"')).toBe(1)
    expect(count(markup, '<nuxy-kbd')).toBe(4) // ⌃ C, ⌃ R
    expect(markup).toContain('<nuxy-shortcut-hint')
    expect(markup).not.toContain('nuxy-icon-button')
    // The message sender is not an ARIA role.
    expect(markup).toContain('sender=')
    expect(markup).not.toMatch(/<nuxy-chat-message[^>]*\srole=/)
    // The chips sit after the last message, not the first one.
    expect(markup.lastIndexOf('slot="actions"')).toBeGreaterThan(
      markup.lastIndexOf('<nuxy-chat-message')
    )
  })

  it('hides the retry chip when Ctrl+R cannot run', () => {
    const el = mountWith([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ])
    el.controller.canRetry = false
    const markup = flatten(el.render())
    expect(count(markup, '<nuxy-kbd')).toBe(2) // ⌃ C only
  })

  it('shows no chips while the last reply is still streaming', () => {
    const el = mountWith(
      [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'partial' },
      ],
      true
    )
    expect(flatten(el.render())).not.toContain('slot="actions"')
  })

  it('clicking a chip runs the same handler as its shortcut', () => {
    const el = mountWith([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ])
    const handlers: Array<() => void> = []
    const collect = (v: unknown): void => {
      if (typeof v === 'function') handlers.push(v as () => void)
      else if (Array.isArray(v)) {
        v.forEach(collect)
        ;((v as unknown as { interpolated?: unknown[] }).interpolated ?? []).forEach(collect)
      }
    }
    collect(el.renderShortcutChips())
    handlers.forEach((h) => h())
    expect(el.controller.handleCopyLastMessage).toHaveBeenCalledTimes(1)
    expect(el.controller.handleRetry).toHaveBeenCalledTimes(1)
  })
})
