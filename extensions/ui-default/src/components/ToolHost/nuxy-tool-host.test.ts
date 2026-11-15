// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { DeeplinkSource, QueryAttachment } from '@nuxyorg/core'
import './nuxy-tool-host.ts'
import type { NuxyToolHostElement } from './nuxy-tool-host.ts'

const TAG = 'nuxy-tool-host-test-probe'

/** Records the attachments it had when it was connected / activated. */
class ProbeTool extends HTMLElement {
  query = ''
  committedQuery = ''
  extensionId = ''
  attachments?: QueryAttachment[]
  deeplinkSource?: DeeplinkSource | null
  attachmentsAtConnect: QueryAttachment[] | undefined = undefined
  deeplinkSourceAtConnect: DeeplinkSource | null | undefined = undefined
  connectedCallback(): void {
    this.attachmentsAtConnect = this.attachments
    this.deeplinkSourceAtConnect = this.deeplinkSource
  }
}
if (!customElements.get(TAG)) customElements.define(TAG, ProbeTool)

const IMAGE: QueryAttachment = {
  kind: 'image',
  path: '/home/u/.cache/nuxy/attachments/' + 'a'.repeat(40) + '.png',
  mime: 'image/png',
  width: 10,
  height: 10,
  size: 100,
  sha1: 'a'.repeat(40),
}

async function mountHost(attachments?: QueryAttachment[]): Promise<NuxyToolHostElement> {
  const host = document.createElement('nuxy-tool-host') as NuxyToolHostElement
  if (attachments) host.attachments = attachments
  document.body.appendChild(host)
  host.extensionId = 'com.test.probe'
  await vi.waitFor(() => expect(host.firstElementChild).not.toBeNull())
  return host
}

describe('nuxy-tool-host attachments', () => {
  beforeEach(() => {
    vi.stubGlobal('Function', function () {
      return () => Promise.resolve()
    })
    ;(window as unknown as { core: unknown }).core = {
      tools: { resolveElementTag: vi.fn(async () => TAG) },
      shell: { refreshShellActions: vi.fn() },
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('defaults to an empty list', () => {
    const host = document.createElement('nuxy-tool-host') as NuxyToolHostElement
    expect(host.attachments).toEqual([])
  })

  it('hands attachments to the tool before it is connected', async () => {
    const host = await mountHost([IMAGE])
    const tool = host.firstElementChild as ProbeTool
    expect(tool.attachmentsAtConnect).toEqual([IMAGE])
    expect(tool.attachments).toEqual([IMAGE])
  })

  it('forwards later changes to the mounted tool', async () => {
    const host = await mountHost()
    const tool = host.firstElementChild as ProbeTool
    expect(tool.attachments).toEqual([])
    host.attachments = [IMAGE]
    expect(tool.attachments).toEqual([IMAGE])
    host.attachments = []
    expect(tool.attachments).toEqual([])
  })
})

describe('nuxy-tool-host deeplinkSource', () => {
  beforeEach(() => {
    vi.stubGlobal('Function', function () {
      return () => Promise.resolve()
    })
    ;(window as unknown as { core: unknown }).core = {
      tools: { resolveElementTag: vi.fn(async () => TAG) },
      shell: { refreshShellActions: vi.fn() },
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('defaults to null', () => {
    const host = document.createElement('nuxy-tool-host') as NuxyToolHostElement
    expect(host.deeplinkSource).toBeNull()
  })

  it('hands the source to the tool before it is connected', async () => {
    const host = document.createElement('nuxy-tool-host') as NuxyToolHostElement
    host.deeplinkSource = 'external'
    document.body.appendChild(host)
    host.extensionId = 'com.test.probe'
    await vi.waitFor(() => expect(host.firstElementChild).not.toBeNull())
    const tool = host.firstElementChild as ProbeTool
    expect(tool.deeplinkSourceAtConnect).toBe('external')
  })

  it('forwards later changes to the mounted tool', async () => {
    const host = await mountHost()
    const tool = host.firstElementChild as ProbeTool
    expect(tool.deeplinkSource).toBeNull()
    host.deeplinkSource = 'internal'
    expect(tool.deeplinkSource).toBe('internal')
    host.deeplinkSource = null
    expect(tool.deeplinkSource).toBeNull()
  })
})
