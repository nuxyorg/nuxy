// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, html } from '@nuxyorg/core'

vi.mock('../../utils/resolve-image-url.ts', () => ({
  resolveImageUrl: vi.fn(),
}))

import { resolveImageUrl } from '../../utils/resolve-image-url.ts'
import './nuxy-media-preview.ts'
import type { NuxyMediaPreviewElement } from './nuxy-media-preview.ts'

const mockResolve = vi.mocked(resolveImageUrl)

afterEach(() => {
  document.body.replaceChildren()
  vi.clearAllMocks()
})

describe('nuxy-media-preview', () => {
  beforeEach(() => {
    mockResolve.mockResolvedValue(null)
  })

  it('re-renders when the title attribute changes', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`<nuxy-media-preview title="First" layout="vertical" size="lg"></nuxy-media-preview>`,
      container
    )

    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    await el.updateComplete
    expect(el.shadowRoot?.querySelector('.nuxy-media-preview__title')?.textContent).toBe('First')

    el.title = 'Second'
    await el.updateComplete
    expect(el.shadowRoot?.querySelector('.nuxy-media-preview__title')?.textContent).toBe('Second')
  })

  it('formats a numeric duration property (seconds) without throwing', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(
      html`<nuxy-media-preview
        thumbnail="https://example.com/t.jpg"
        title="Video"
        .duration=${125 as unknown as string}
        size="sm"
      ></nuxy-media-preview>`,
      container
    )
    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    mockResolve.mockResolvedValue('https://example.com/t.jpg')
    await el.updateComplete
    await vi.waitFor(() =>
      expect(el.shadowRoot?.querySelector('.nuxy-media-preview__duration')?.textContent).toBe(
        '2:05'
      )
    )
  })

  it('renders img only after resolveImageUrl succeeds', async () => {
    mockResolve.mockResolvedValue('https://example.com/ok.jpg')

    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`<nuxy-media-preview
        thumbnail="https://example.com/try.jpg"
        title="Video"
        size="sm"
      ></nuxy-media-preview>`,
      container
    )

    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    await el.updateComplete
    await new Promise((r) => setTimeout(r, 0))
    await el.updateComplete

    expect(mockResolve).toHaveBeenCalledWith('https://example.com/try.jpg', '')
    const img = el.shadowRoot?.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://example.com/ok.jpg')
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('never renders img while probing', async () => {
    let resolveProbe!: (value: string | null) => void
    mockResolve.mockReturnValue(
      new Promise((resolve) => {
        resolveProbe = resolve
      })
    )

    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`<nuxy-media-preview
        thumbnail="https://example.com/pending.jpg"
        title="Video"
        size="sm"
      ></nuxy-media-preview>`,
      container
    )

    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    await el.updateComplete
    expect(el.shadowRoot?.querySelector('img')).toBeNull()
    expect(el.shadowRoot?.querySelector('.nuxy-media-preview__thumbnail-container')).not.toBeNull()

    resolveProbe('https://example.com/pending.jpg')
    await new Promise((r) => setTimeout(r, 0))
    await el.updateComplete
    expect(el.shadowRoot?.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/pending.jpg'
    )
  })

  it('shows a placeholder icon when all thumbnail urls fail', async () => {
    mockResolve.mockResolvedValue(null)

    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`<nuxy-media-preview
        thumbnail="https://example.com/missing.jpg"
        placeholder-icon="video"
        title="Video"
        size="sm"
      ></nuxy-media-preview>`,
      container
    )

    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    await el.updateComplete
    await new Promise((r) => setTimeout(r, 0))
    await el.updateComplete

    expect(el.shadowRoot?.querySelector('img')).toBeNull()
    expect(el.shadowRoot?.querySelector('nuxy-icon')?.getAttribute('name')).toBe('video')
  })

  it('shows a placeholder icon when thumbnail is empty and placeholder-icon is set', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`<nuxy-media-preview
        placeholder-icon="video"
        title="Video"
        size="sm"
      ></nuxy-media-preview>`,
      container
    )

    const el = container.querySelector('nuxy-media-preview') as NuxyMediaPreviewElement
    await el.updateComplete

    expect(el.shadowRoot?.querySelector('img')).toBeNull()
    expect(el.shadowRoot?.querySelector('nuxy-icon')?.getAttribute('name')).toBe('video')
    expect(mockResolve).not.toHaveBeenCalled()
  })
})
