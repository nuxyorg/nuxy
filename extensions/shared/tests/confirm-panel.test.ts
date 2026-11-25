// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@nuxyorg/core'
import { renderConfirmPanel } from '../confirm-panel.ts'

describe('renderConfirmPanel', () => {
  let host: HTMLElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    host.remove()
  })

  it('renders the title, item card, and both action labels', () => {
    render(
      renderConfirmPanel({
        icon: 'download',
        title: 'Add this torrent?',
        items: [{ title: 'Phantom Blade', detail: 'D8D0D658…914E3' }],
        primaryLabel: 'Add torrent',
        secondaryLabel: 'Discard',
        focusedIndex: 0,
        hint: 'Enter adds, Delete discards.',
        onPrimary: () => {},
        onSecondary: () => {},
      }),
      host
    )

    expect(host.textContent).toContain('Add this torrent?')
    expect(host.textContent).toContain('Phantom Blade')
    expect(host.textContent).toContain('D8D0D658…914E3')
    expect(host.textContent).toContain('Add torrent')
    expect(host.textContent).toContain('Discard')
    expect(host.textContent).toContain('Enter adds')

    const buttons = host.querySelectorAll('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]?.classList.contains('nuxy-confirm-panel__btn--active')).toBe(true)
    expect(buttons[1]?.classList.contains('nuxy-confirm-panel__btn--active')).toBe(false)
  })

  it('marks the secondary button active when focusedIndex is 1', () => {
    render(
      renderConfirmPanel({
        title: 'Confirm?',
        items: [],
        primaryLabel: 'Add',
        secondaryLabel: 'Discard',
        focusedIndex: 1,
        onPrimary: () => {},
        onSecondary: () => {},
      }),
      host
    )

    const buttons = host.querySelectorAll('button')
    expect(buttons[0]?.classList.contains('nuxy-confirm-panel__btn--active')).toBe(false)
    expect(buttons[1]?.classList.contains('nuxy-confirm-panel__btn--active')).toBe(true)
  })

  it('fires onPrimary / onSecondary from the buttons', () => {
    const onPrimary = vi.fn()
    const onSecondary = vi.fn()
    render(
      renderConfirmPanel({
        title: 'Confirm?',
        items: [{ title: 'x' }],
        primaryLabel: 'Add',
        secondaryLabel: 'Discard',
        focusedIndex: 0,
        onPrimary,
        onSecondary,
      }),
      host
    )

    host.querySelectorAll('button')[0]?.click()
    host.querySelectorAll('button')[1]?.click()
    expect(onPrimary).toHaveBeenCalledTimes(1)
    expect(onSecondary).toHaveBeenCalledTimes(1)
  })

  it('disables both buttons when disabled is set', () => {
    render(
      renderConfirmPanel({
        title: 'Confirm?',
        items: [],
        primaryLabel: 'Add',
        secondaryLabel: 'Discard',
        focusedIndex: 0,
        disabled: true,
        onPrimary: () => {},
        onSecondary: () => {},
      }),
      host
    )

    const buttons = [...host.querySelectorAll('button')]
    expect(buttons.every((b) => b.disabled)).toBe(true)
  })
})
