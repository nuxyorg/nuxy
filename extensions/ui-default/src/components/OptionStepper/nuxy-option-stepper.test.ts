// @vitest-environment happy-dom

import { describe, it, expect, beforeEach } from 'vitest'
import './nuxy-option-stepper.ts'
import { stepDirection, type NuxyOptionStepperElement } from './nuxy-option-stepper.ts'

const OPTIONS = JSON.stringify([
  { value: '2', label: '2' },
  { value: '4', label: '4' },
  { value: '8', label: '8' },
  { value: '16', label: '16' },
])

describe('stepDirection', () => {
  it('is +1 for the next option and -1 for the previous one', () => {
    expect(stepDirection(1, 2, 4)).toBe(1)
    expect(stepDirection(2, 1, 4)).toBe(-1)
  })

  it('follows the wrap-around as the short way', () => {
    expect(stepDirection(3, 0, 4)).toBe(1)
    expect(stepDirection(0, 3, 4)).toBe(-1)
  })

  it('is +1 for an unknown start', () => {
    expect(stepDirection(-1, 2, 4)).toBe(1)
  })
})

describe('nuxy-option-stepper', () => {
  let host: NuxyOptionStepperElement

  beforeEach(async () => {
    host = document.createElement('nuxy-option-stepper') as NuxyOptionStepperElement
    host.setAttribute('options', OPTIONS)
    host.value = '8'
    document.body.replaceChildren(host)
    await host.updateComplete
  })

  it('shows the label of the value between chevron icons', () => {
    const root = host.shadowRoot!
    expect(root.querySelector('.nuxy-option-stepper__label--current')?.textContent?.trim()).toBe(
      '8'
    )
    const icons = [...root.querySelectorAll('nuxy-icon')].map((i) => i.getAttribute('name'))
    expect(icons).toEqual(['chevron-left', 'chevron-right'])
    expect(root.textContent).not.toMatch(/[‹›<>]/)
  })

  it('asks for the neighbor option when a chevron is clicked', async () => {
    const seen: Array<{ value: string; direction: number }> = []
    host.addEventListener('nuxy-option-stepper-change', (e) =>
      seen.push((e as CustomEvent<{ value: string; direction: number }>).detail)
    )
    const [prev, next] = host.shadowRoot!.querySelectorAll<HTMLElement>(
      '.nuxy-option-stepper__chevron'
    )
    next.click()
    prev.click()
    expect(seen).toEqual([
      { value: '16', direction: 1 },
      { value: '4', direction: -1 },
    ])
    // Controlled: the value changes only when the parent sets it.
    expect(host.value).toBe('8')
  })

  it('keeps the leaving label until its slide ends', async () => {
    host.value = '16'
    await host.updateComplete
    const root = host.shadowRoot!
    expect(root.querySelector('.nuxy-option-stepper__label--current')?.textContent?.trim()).toBe(
      '16'
    )
    expect(root.querySelector('.nuxy-option-stepper__label--leaving')?.textContent?.trim()).toBe(
      '8'
    )
  })

  it('marks itself active for the row that has the keyboard', async () => {
    host.active = true
    await host.updateComplete
    expect(host.hasAttribute('active')).toBe(true)
  })

  it('reserves the widest label, so a change never moves the chevrons', () => {
    const sizers = [...host.shadowRoot!.querySelectorAll('.nuxy-option-stepper__label--sizer')].map(
      (el) => el.textContent?.trim()
    )
    expect(sizers).toEqual(['2', '4', '8', '16'])
  })

  it('slides the way the parent says, even where both ways are as short', async () => {
    host.setAttribute(
      'options',
      JSON.stringify([
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ])
    )
    host.value = 'a'
    await host.updateComplete
    host.direction = -1
    host.value = 'b'
    await host.updateComplete
    expect(
      host.shadowRoot!.querySelector('.nuxy-option-stepper__viewport')?.getAttribute('data-slide')
    ).toBe('-1')
  })

  describe('editable', () => {
    beforeEach(async () => {
      host.editable = true
      host.value = '8'
      await host.updateComplete
    })

    function input(): HTMLInputElement | null {
      return host.shadowRoot!.querySelector('.nuxy-option-stepper__input')
    }

    it('shows an input in place of the label while editing', async () => {
      expect(input()).toBeNull()
      host.editing = true
      await host.updateComplete
      expect(input()?.value).toBe('8')
      expect(host.shadowRoot!.querySelector('.nuxy-option-stepper__label--current')).toBeNull()
    })

    it('ignores editing unless editable', async () => {
      host.editable = false
      host.editing = true
      await host.updateComplete
      expect(input()).toBeNull()
    })

    it('commits the typed value on Enter', async () => {
      host.editing = true
      await host.updateComplete
      const seen: string[] = []
      host.addEventListener('nuxy-option-stepper-commit', (e) =>
        seen.push((e as CustomEvent<{ value: string }>).detail.value)
      )
      input()!.value = '6'
      input()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(seen).toEqual(['6'])
    })

    it('cancels on Escape without letting it reach the shell', async () => {
      host.editing = true
      await host.updateComplete
      let cancelled = 0
      let leaked = 0
      host.addEventListener('nuxy-option-stepper-cancel', () => cancelled++)
      const onWindow = (): void => {
        leaked++
      }
      window.addEventListener('keydown', onWindow)
      input()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
      )
      window.removeEventListener('keydown', onWindow)
      expect(cancelled).toBe(1)
      expect(leaked).toBe(0)
    })

    it('commits on blur', async () => {
      host.editing = true
      await host.updateComplete
      const seen: string[] = []
      host.addEventListener('nuxy-option-stepper-commit', (e) =>
        seen.push((e as CustomEvent<{ value: string }>).detail.value)
      )
      input()!.value = '/mnt/x'
      input()!.dispatchEvent(new FocusEvent('blur'))
      expect(seen).toEqual(['/mnt/x'])
    })
  })
})
