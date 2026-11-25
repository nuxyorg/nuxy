// @vitest-environment happy-dom

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-list.ts'
import '../ListItem/nuxy-list-item.ts'
import type { NuxyListElement } from './nuxy-list.ts'
import {
  installFakeResizeObserver,
  triggerResize,
  type FakeResizeObserver,
} from '../../hooks/fake-resize-observer.test-util.ts'

afterEach(() => {
  document.body.replaceChildren()
})

describe('nuxy-list indicator', () => {
  it('positions the indicator on the active list item', async () => {
    render(
      html`
        <nuxy-list active-index="1">
          <nuxy-list-item>One</nuxy-list-item>
          <nuxy-list-item>Two</nuxy-list-item>
          <nuxy-list-item>Three</nuxy-list-item>
        </nuxy-list>
      `,
      document.body
    )

    const list = document.querySelector('nuxy-list') as NuxyListElement
    Object.defineProperty(list, 'offsetHeight', { value: 90, configurable: true })
    const items = Array.from(list.querySelectorAll('nuxy-list-item')) as HTMLElement[]
    items.forEach((item, index) => {
      Object.defineProperty(item, 'offsetTop', { value: index * 30, configurable: true })
      Object.defineProperty(item, 'offsetHeight', { value: 30, configurable: true })
    })
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = list.shadowRoot?.querySelector('.indicator') as HTMLElement | null
    const activeItem = items[1]

    expect(indicator).toBeTruthy()
    expect(indicator!.classList.contains('visible')).toBe(true)
    expect(indicator!.style.transform).toBe(`translateY(${activeItem.offsetTop}px)`)
    expect(indicator!.style.height).toBe(`${activeItem.offsetHeight}px`)
  })

  it('updates indicator when a list item is removed but active-index is unchanged', async () => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    list.activeIndex = 1
    const items = ['One', 'Two', 'Three'].map((label) => {
      const item = document.createElement('nuxy-list-item')
      item.textContent = label
      list.appendChild(item)
      return item
    })
    document.body.appendChild(list)

    Object.defineProperty(list, 'offsetHeight', { value: 90, configurable: true })
    items.forEach((item, index) => {
      Object.defineProperty(item, 'offsetTop', { value: index * 30, configurable: true })
      Object.defineProperty(item, 'offsetHeight', { value: 30, configurable: true })
    })
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    items[0].remove()
    Object.defineProperty(items[2], 'offsetTop', { value: 30, configurable: true })
    await Promise.resolve()
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = list.shadowRoot?.querySelector('.indicator') as HTMLElement | null

    expect(indicator!.classList.contains('visible')).toBe(true)
    expect(indicator!.style.transform).toBe(`translateY(${items[2].offsetTop}px)`)
  })

  it('updates indicator when active-index changes', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    render(
      html`
        <nuxy-list active-index="0">
          <nuxy-list-item>One</nuxy-list-item>
          <nuxy-list-item>Two</nuxy-list-item>
        </nuxy-list>
      `,
      container
    )

    const list = container.querySelector('nuxy-list') as NuxyListElement
    Object.defineProperty(list, 'offsetHeight', { value: 60, configurable: true })
    const items = Array.from(list.querySelectorAll('nuxy-list-item')) as HTMLElement[]
    items.forEach((item, index) => {
      Object.defineProperty(item, 'offsetTop', { value: index * 30, configurable: true })
      Object.defineProperty(item, 'offsetHeight', { value: 30, configurable: true })
    })
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    list.activeIndex = 1
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = list.shadowRoot?.querySelector('.indicator') as HTMLElement | null

    expect(indicator!.classList.contains('visible')).toBe(true)
    expect(indicator!.style.transform).toBe(`translateY(${items[1].offsetTop}px)`)
  })

  it('reflects uniform-items attribute', async () => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    list.uniformItems = true
    list.activeIndex = 0
    list.appendChild(document.createElement('nuxy-list-item'))
    document.body.appendChild(list)
    await list.updateComplete

    expect(list.uniformItems).toBe(true)
    expect(list.hasAttribute('uniform-items')).toBe(true)
  })

  it('snaps the indicator when list-key changes (no slide from old rows)', async () => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    list.listKey = 'categories'
    list.activeIndex = 0
    const first = document.createElement('nuxy-list-item')
    first.textContent = 'System'
    list.appendChild(first)
    document.body.appendChild(list)

    Object.defineProperty(list, 'offsetHeight', { value: 60, configurable: true })
    Object.defineProperty(first, 'offsetTop', { value: 0, configurable: true })
    Object.defineProperty(first, 'offsetHeight', { value: 30, configurable: true })
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const indicator = list.shadowRoot!.querySelector('.indicator') as HTMLElement
    const snaps: string[] = []
    Object.defineProperty(indicator, 'offsetHeight', {
      configurable: true,
      get() {
        snaps.push(indicator.style.transition)
        return 30
      },
    })

    first.remove()
    const tool = document.createElement('nuxy-list-item')
    tool.textContent = 'Power'
    list.appendChild(tool)
    Object.defineProperty(tool, 'offsetTop', { value: 0, configurable: true })
    Object.defineProperty(tool, 'offsetHeight', { value: 30, configurable: true })
    list.listKey = 'category:system'
    list.activeIndex = 0
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    expect(indicator.style.transform).toBe('translateY(0px)')
    expect(snaps).toContain('none')
  })
})

describe('nuxy-list indicator follows size changes', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  let observers: FakeResizeObserver[] = []

  beforeEach(() => {
    observers = installFakeResizeObserver()
  })

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver
  })

  const setSize = (el: HTMLElement, top: number, height: number) => {
    Object.defineProperty(el, 'offsetTop', { value: top, configurable: true })
    Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true })
  }

  const setup = async (activeIndex: number) => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    list.activeIndex = activeIndex
    const items = ['One', 'Two', 'Three'].map((label) => {
      const item = document.createElement('nuxy-list-item')
      item.textContent = label
      list.appendChild(item)
      return item
    })
    document.body.appendChild(list)
    Object.defineProperty(list, 'offsetHeight', { value: 90, configurable: true })
    items.forEach((item, index) => setSize(item, index * 30, 30))
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))
    const indicator = list.shadowRoot!.querySelector('.indicator') as HTMLElement
    return { list, items, indicator }
  }

  it('grows with the active row when its content gets taller (no DOM insertion)', async () => {
    const { items, indicator } = await setup(1)
    expect(indicator.style.height).toBe('30px')

    // e.g. the meta text wraps to a second line, or a lazy image finishes loading
    setSize(items[1], 30, 52)
    setSize(items[2], 82, 30)
    triggerResize(observers)

    expect(indicator.style.height).toBe('52px')
    expect(indicator.style.transform).toBe('translateY(30px)')
  })

  it('moves when a row above the active one grows', async () => {
    const { items, indicator } = await setup(2)
    expect(indicator.style.transform).toBe('translateY(60px)')

    setSize(items[0], 0, 50)
    setSize(items[1], 50, 30)
    setSize(items[2], 80, 30)
    triggerResize(observers)

    expect(indicator.style.transform).toBe('translateY(80px)')
  })

  it('follows a growing row without restarting the transition every frame', async () => {
    const { items, indicator } = await setup(1)
    const snaps: string[] = []
    Object.defineProperty(indicator, 'offsetHeight', {
      configurable: true,
      get: () => {
        snaps.push(indicator.style.transition)
        return 0
      },
    })
    // Let the initial show's slide window run out.
    await new Promise((r) => setTimeout(r, 200))

    setSize(items[1], 30, 40)
    triggerResize(observers)
    setSize(items[1], 30, 50)
    triggerResize(observers)

    expect(snaps).toEqual(['none', 'none'])
    expect(indicator.style.height).toBe('50px')
  })

  it('does not cut a keyboard slide short when the new row resizes', async () => {
    const { list, items, indicator } = await setup(0)
    await new Promise((r) => setTimeout(r, 200))

    list.activeIndex = 1
    await list.updateComplete
    await new Promise((r) => requestAnimationFrame(r))

    const snaps: string[] = []
    Object.defineProperty(indicator, 'offsetHeight', {
      configurable: true,
      get: () => {
        snaps.push(indicator.style.transition)
        return 0
      },
    })
    setSize(items[1], 30, 44)
    triggerResize(observers)

    expect(snaps).toEqual([])
    expect(indicator.style.height).toBe('44px')
  })

  it('observes rows added after the first render', async () => {
    const { list } = await setup(0)
    const added = document.createElement('nuxy-list-item')
    list.appendChild(added)
    await new Promise((r) => setTimeout(r, 0))

    expect(observers.some((o) => o.observed.has(added))).toBe(true)
  })

  it('stops observing once disconnected', async () => {
    const { list } = await setup(0)
    list.remove()
    expect(observers.every((o) => o.disconnected)).toBe(true)
  })
})

describe('nuxy-list current-index', () => {
  const setup = async (activeIndex: number, currentIndex?: number) => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    list.activeIndex = activeIndex
    if (currentIndex !== undefined) list.currentIndex = currentIndex
    const items = ['One', 'Two', 'Three'].map((label) => {
      const item = document.createElement('nuxy-list-item')
      item.textContent = label
      list.appendChild(item)
      return item
    })
    document.body.appendChild(list)
    await list.updateComplete
    return { list, items }
  }

  it('dims the list and marks the current row while focus is elsewhere', async () => {
    const { list, items } = await setup(-1, 1)
    expect(list.hasAttribute('dimmed')).toBe(true)
    expect(items.map((i) => i.hasAttribute('current'))).toEqual([false, true, false])
  })

  it('does not dim without a current-index (deselect, e.g. back to the search box)', async () => {
    const { list, items } = await setup(-1)
    expect(list.hasAttribute('dimmed')).toBe(false)
    expect(items.some((i) => i.hasAttribute('current'))).toBe(false)
  })

  it('stops dimming once the list is active again', async () => {
    const { list, items } = await setup(-1, 2)
    list.activeIndex = 2
    await list.updateComplete
    expect(list.hasAttribute('dimmed')).toBe(false)
    expect(items.some((i) => i.hasAttribute('current'))).toBe(false)
  })

  it('moves the current mark when current-index changes or rows are re-rendered', async () => {
    const { list, items } = await setup(-1, 0)
    list.currentIndex = 2
    await list.updateComplete
    expect(items.map((i) => i.hasAttribute('current'))).toEqual([false, false, true])

    const fresh = document.createElement('nuxy-list-item')
    list.replaceChildren(fresh, document.createElement('nuxy-list-item'))
    await new Promise((r) => setTimeout(r, 0))
    list.currentIndex = 0
    await list.updateComplete
    expect(fresh.hasAttribute('current')).toBe(true)
  })
})

describe('nuxy-list compact', () => {
  it('reflects the compact attribute', async () => {
    const list = document.createElement('nuxy-list') as NuxyListElement
    document.body.appendChild(list)
    expect(list.hasAttribute('compact')).toBe(false)
    list.compact = true
    await list.updateComplete
    expect(list.hasAttribute('compact')).toBe(true)
    list.compact = false
    await list.updateComplete
    expect(list.hasAttribute('compact')).toBe(false)
  })
})
