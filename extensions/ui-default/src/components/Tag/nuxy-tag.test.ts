// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import './nuxy-tag.ts'
import { NuxyTagElement } from './nuxy-tag.ts'

const styles = () => String((NuxyTagElement.styles as { cssText: string }).cssText)

describe('nuxy-tag variants', () => {
  it('has an accent variant driven by --control-accent', () => {
    const block = styles().match(/:host\(\[variant='accent'\]\)\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(block).toContain('var(--control-accent)')
    expect(block).not.toContain('--syntax-operator')
  })
})

async function mountTag(attrs: Partial<NuxyTagElement>): Promise<NuxyTagElement> {
  const el = document.createElement('nuxy-tag') as NuxyTagElement
  Object.assign(el, attrs)
  el.textContent = 'tag'
  document.body.replaceChildren(el)
  await el.updateComplete
  return el
}

describe('nuxy-tag removable', () => {
  it('shows a visible close icon when removable', async () => {
    const el = await mountTag({ removable: true })
    const icon = el.shadowRoot!.querySelector('.nuxy-tag__remove nuxy-icon')
    expect(icon?.getAttribute('name')).toBe('close')
    expect(Number(icon?.getAttribute('size'))).toBeGreaterThanOrEqual(12)
  })

  it('has no close icon otherwise', async () => {
    const el = await mountTag({})
    expect(el.shadowRoot!.querySelector('.nuxy-tag__remove')).toBeNull()
  })

  it('dispatches nuxy-tag-remove when the icon is clicked', async () => {
    const el = await mountTag({ removable: true })
    let fired = 0
    el.addEventListener('nuxy-tag-remove', () => fired++)
    ;(el.shadowRoot!.querySelector('.nuxy-tag__remove') as HTMLElement).click()
    expect(fired).toBe(1)
  })
})
