// @vitest-environment happy-dom

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-grid.ts'
import type { NuxyGridElement, NuxyGridItemElement } from './nuxy-grid.ts'
import {
  installFakeResizeObserver,
  triggerResize,
  type FakeResizeObserver,
} from '../../hooks/fake-resize-observer.test-util.ts'

async function mockGridItemOffsets(
  items: NuxyGridItemElement[],
  layout: (index: number) => { left: number; top: number; width: number; height: number }
): Promise<void> {
  for (const [index, item] of items.entries()) {
    await item.updateComplete
    const btn = item.shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    const { left, top, width, height } = layout(index)
    Object.defineProperty(btn, 'offsetLeft', { value: left, configurable: true })
    Object.defineProperty(btn, 'offsetTop', { value: top, configurable: true })
    Object.defineProperty(btn, 'offsetWidth', { value: width, configurable: true })
    Object.defineProperty(btn, 'offsetHeight', { value: height, configurable: true })
  }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-grid indicator', () => {
  it('positions the indicator on the active grid item using both axes', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid cols="3" gap="8" active-index="1">
          <nuxy-grid-item>A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
          <nuxy-grid-item>C</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const grid = container.querySelector('nuxy-grid') as NuxyGridElement
    Object.defineProperty(grid, 'offsetHeight', { value: 90, configurable: true })
    const items = Array.from(grid.querySelectorAll('nuxy-grid-item')) as NuxyGridItemElement[]
    await mockGridItemOffsets(items, (index) => ({
      left: index * 40,
      top: 0,
      width: 40,
      height: 40,
    }))
    await grid.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = grid.shadowRoot?.querySelector('.indicator') as HTMLElement | null
    const activeItem = items[1]
    const activeBtn = activeItem.shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement

    expect(indicator).toBeTruthy()
    expect(indicator!.classList.contains('visible')).toBe(true)
    expect(indicator!.style.transform).toBe(
      `translate(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px)`
    )
    expect(indicator!.style.width).toBe(`${activeBtn.offsetWidth}px`)
    expect(indicator!.style.height).toBe(`${activeBtn.offsetHeight}px`)
  })

  it('updates indicator when active-index changes to a new row', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid cols="2" gap="8" active-index="0">
          <nuxy-grid-item>A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
          <nuxy-grid-item>C</nuxy-grid-item>
          <nuxy-grid-item>D</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const grid = container.querySelector('nuxy-grid') as NuxyGridElement
    Object.defineProperty(grid, 'offsetHeight', { value: 90, configurable: true })
    const items = Array.from(grid.querySelectorAll('nuxy-grid-item')) as NuxyGridItemElement[]
    await mockGridItemOffsets(items, (index) => ({
      left: (index % 2) * 40,
      top: Math.floor(index / 2) * 40,
      width: 40,
      height: 40,
    }))
    await grid.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    grid.activeIndex = 3
    await grid.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = grid.shadowRoot?.querySelector('.indicator') as HTMLElement | null

    const activeBtn = items[3].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement

    expect(indicator!.classList.contains('visible')).toBe(true)
    expect(indicator!.style.transform).toBe(
      `translate(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px)`
    )
  })

  it('uses auto-fill minmax when min-cell-width is set', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid min-cell-width="150" gap="12">
          <nuxy-grid-item>A</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const grid = container.querySelector('nuxy-grid') as NuxyGridElement
    await grid.updateComplete
    expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fill, minmax(min(150px, 100%), 1fr))')
  })

  it('keeps square cells at 1:1 when the square attribute is set', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid cols="2" gap="4">
          <nuxy-grid-item square>A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const items = Array.from(container.querySelectorAll('nuxy-grid-item')) as NuxyGridItemElement[]
    await items[0].updateComplete
    await items[1].updateComplete

    const squareBtn = items[0].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    const defaultBtn = items[1].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    expect(getComputedStyle(squareBtn).aspectRatio).toBe('1 / 1')
    // happy-dom reports unset aspect-ratio as "" rather than "auto"
    expect(getComputedStyle(defaultBtn).aspectRatio).not.toBe('1 / 1')
    expect(items[0].hasAttribute('square')).toBe(true)
    expect(items[1].hasAttribute('square')).toBe(false)
  })

  it('aligns cell content to the top-start when align="start" is set', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid cols="2">
          <nuxy-grid-item align="start">A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const items = Array.from(container.querySelectorAll('nuxy-grid-item')) as NuxyGridItemElement[]
    await items[0].updateComplete
    await items[1].updateComplete

    const startBtn = items[0].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    const defaultBtn = items[1].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    expect(getComputedStyle(startBtn).justifyContent).toBe('flex-start')
    expect(getComputedStyle(startBtn).alignItems).toBe('stretch')
    expect(getComputedStyle(defaultBtn).justifyContent).toBe('center')
  })

  it('hides the indicator when active-index is -1', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-grid cols="2" gap="8" active-index="-1">
          <nuxy-grid-item>A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )

    const grid = container.querySelector('nuxy-grid') as NuxyGridElement
    Object.defineProperty(grid, 'offsetHeight', { value: 90, configurable: true })
    await grid.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = grid.shadowRoot?.querySelector('.indicator') as HTMLElement | null
    expect(indicator!.classList.contains('visible')).toBe(false)
  })
})

describe('nuxy-grid indicator follows size changes', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  let observers: FakeResizeObserver[] = []

  beforeEach(() => {
    observers = installFakeResizeObserver()
  })

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver
  })

  it('grows with the active cell when its content gets taller', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    render(
      html`
        <nuxy-grid cols="2" active-index="1">
          <nuxy-grid-item>A</nuxy-grid-item>
          <nuxy-grid-item>B</nuxy-grid-item>
        </nuxy-grid>
      `,
      container
    )
    const grid = container.querySelector('nuxy-grid') as NuxyGridElement
    Object.defineProperty(grid, 'offsetHeight', { value: 40, configurable: true })
    const items = Array.from(grid.querySelectorAll('nuxy-grid-item')) as NuxyGridItemElement[]
    const layout = (h: number) => (index: number) => ({
      left: index * 40,
      top: 0,
      width: 40,
      height: h,
    })
    await mockGridItemOffsets(items, layout(40))
    await grid.updateComplete
    await new Promise((r) => requestAnimationFrame(r))
    await new Promise((r) => requestAnimationFrame(r))

    const activeBtn = items[1].shadowRoot!.querySelector('.nuxy-grid-item') as HTMLElement
    expect(observers.some((o) => o.observed.has(activeBtn))).toBe(true)

    await mockGridItemOffsets(items, layout(64))
    triggerResize(observers)

    const indicator = grid.shadowRoot!.querySelector('.indicator') as HTMLElement
    expect(indicator.style.height).toBe('64px')
  })
})
