import { describe, it, expect, vi } from 'vitest'
import { registerShellCssProperties, SHELL_CSS_PROPERTIES } from '../utils/css-properties.ts'

describe('registerShellCssProperties', () => {
  it('registers the animated gradient angles as non-inherited <angle> properties', () => {
    const registerProperty = vi.fn()
    registerShellCssProperties({ registerProperty })
    expect(SHELL_CSS_PROPERTIES.map((p) => p.name)).toEqual([
      '--nuxy-rainbow-angle',
      '--nuxy-bit-angle',
    ])
    for (const p of SHELL_CSS_PROPERTIES) {
      expect(registerProperty).toHaveBeenCalledWith({
        name: p.name,
        syntax: '<angle>',
        initialValue: '0deg',
        inherits: false,
      })
    }
  })

  it('ignores an already registered property (module loaded twice)', () => {
    const registerProperty = vi.fn(() => {
      throw new DOMException('already registered', 'InvalidModificationError')
    })
    expect(() => registerShellCssProperties({ registerProperty })).not.toThrow()
    expect(registerProperty).toHaveBeenCalledTimes(2)
  })

  it('does nothing without CSS.registerProperty (test DOMs, old engines)', () => {
    expect(() => registerShellCssProperties(undefined)).not.toThrow()
    expect(() => registerShellCssProperties({})).not.toThrow()
  })
})
