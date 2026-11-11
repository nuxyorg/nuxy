/* cspell:ignore ollama */
// @vitest-environment happy-dom

import { describe, it, expect, vi } from 'vitest'

const invoke = vi.fn(async (_ext: string, channel: string) => {
  if (channel === 'ocr') {
    return {
      success: true,
      data: { status: 'ok', text: 'Hi', paragraphs: ['Hello world'], langs: ['eng'] },
    }
  }
  return { success: true, data: undefined }
})
;(window as any).core = {
  ipc: { invoke },
  shell: {
    registerShellActions: vi.fn(),
    refreshShellActions: vi.fn(),
    controlOmniBar: vi.fn(),
    setSearchPlaceholder: vi.fn(),
  },
  events: { on: vi.fn(() => () => {}) },
}

import { resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'
import { NuxyToolImageActionsElement } from '../nuxy-tool-image-actions.ts'

const SHA = '12'.repeat(20)
const IMAGE = {
  kind: 'image' as const,
  path: `/home/u/.cache/nuxy/attachments/${SHA}.png`,
  mime: 'image/png',
  width: 10,
  height: 20,
  size: 2048,
  sha1: SHA,
}

describe('image-actions frontend', () => {
  it('manifest declares the element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-image-actions'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolImageActionsElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('shows an empty state without an image', async () => {
    const el = new NuxyToolImageActionsElement()
    document.body.appendChild(el)
    await el.updateComplete
    expect(el.querySelector('nuxy-empty-state')).not.toBeNull()
    el.remove()
  })

  it('accepts attachments set before connecting and renders paragraphs + thumbnail', async () => {
    const el = new NuxyToolImageActionsElement()
    el.attachments = [IMAGE]
    document.body.appendChild(el)
    await vi.waitFor(async () => {
      await el.updateComplete
      expect(el.querySelector('nuxy-text')?.textContent).toContain('Hello world')
    })
    expect(el.querySelector('img')?.getAttribute('src')).toBe(`nuxy-ext://attachments/${SHA}.png`)
    el.remove()
  })
})
