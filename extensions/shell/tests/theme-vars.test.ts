// @vitest-environment happy-dom

import { describe, it, expect, beforeEach } from 'vitest'
import { applyThemeVars } from '../utils/theme-vars.ts'

describe('applyThemeVars', () => {
  let root: HTMLElement

  beforeEach(() => {
    root = document.createElement('div')
  })

  it('sets colors and tokens as CSS custom properties', () => {
    applyThemeVars(root, { accent: '#f00' }, { 'space-1': '4px' })
    expect(root.style.getPropertyValue('--accent')).toBe('#f00')
    expect(root.style.getPropertyValue('--space-1')).toBe('4px')
  })

  it('removes variables the previous theme set but the new theme does not define', () => {
    applyThemeVars(root, { accent: '#f00', 'shell-frame': '#F9672B' })
    applyThemeVars(root, { accent: '#00f' })
    expect(root.style.getPropertyValue('--accent')).toBe('#00f')
    expect(root.style.getPropertyValue('--shell-frame')).toBe('')
  })

  it('leaves unrelated inline variables alone', () => {
    root.style.setProperty('--ui-font', 'Inter')
    applyThemeVars(root, { accent: '#f00' })
    applyThemeVars(root, { text: '#fff' })
    expect(root.style.getPropertyValue('--ui-font')).toBe('Inter')
  })
})
