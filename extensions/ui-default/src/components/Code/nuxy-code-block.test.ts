// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { NuxyCodeBlockElement } from './nuxy-code-block.ts'

describe('nuxy-code-block', () => {
  it('uses a theme surface for its background (no black overlay on light themes)', () => {
    const cssText = String((NuxyCodeBlockElement.styles as { cssText: string }).cssText)
    const host = cssText.match(/:host\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(host).toMatch(/background:\s*var\(--surface-inset\)/)
    expect(cssText).not.toMatch(/rgba\(0,\s*0,\s*0/)
  })
})
