// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { NuxyCheckboxElement } from './nuxy-checkbox.ts'

describe('nuxy-checkbox', () => {
  it('draws the unchecked box with a readable border, not the surface grey', () => {
    const cssText = String((NuxyCheckboxElement.styles as { cssText: string }).cssText)
    const box = cssText.match(/border:\s*1\.5px solid ([^;]+);/)?.[1]
    expect(box).toBe('var(--text-muted)')
  })
})
