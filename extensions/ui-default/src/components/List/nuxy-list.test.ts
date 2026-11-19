// @vitest-environment happy-dom

import { describe, it, expect, afterEach } from 'vitest'
import { render, html } from '@nuxyorg/core'
import './nuxy-list.ts'
import '../ListItem/nuxy-list-item.ts'
import type { NuxyListElement } from './nuxy-list.ts'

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
