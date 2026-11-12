import { describe, it, expect } from 'vitest'
import { buttonType } from './button-type.ts'

describe('buttonType', () => {
  it('passes through the valid <button type> values', () => {
    expect(buttonType('submit')).toBe('submit')
    expect(buttonType('reset')).toBe('reset')
    expect(buttonType('button')).toBe('button')
  })

  it('falls back to "button" for missing or unknown values', () => {
    expect(buttonType(null)).toBe('button')
    expect(buttonType(undefined)).toBe('button')
    expect(buttonType('')).toBe('button')
    expect(buttonType('SUBMIT ')).toBe('button')
  })
})
