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
