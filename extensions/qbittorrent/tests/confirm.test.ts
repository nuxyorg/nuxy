import { describe, it, expect } from 'vitest'
import { needsConfirmation, parseConfirmMode } from '../utils/confirm.ts'

describe('parseConfirmMode', () => {
  it('accepts the three modes', () => {
    expect(parseConfirmMode('external')).toBe('external')
    expect(parseConfirmMode('always')).toBe('always')
    expect(parseConfirmMode('never')).toBe('never')
  })

  it('falls back to external for anything else', () => {
    expect(parseConfirmMode(null)).toBe('external')
    expect(parseConfirmMode('')).toBe('external')
    expect(parseConfirmMode('sometimes')).toBe('external')
    expect(parseConfirmMode(true)).toBe('external')
  })
})

describe('needsConfirmation', () => {
  it('asks for external deeplinks in external mode', () => {
    expect(needsConfirmation('external', 'external')).toBe(true)
    expect(needsConfirmation('external', 'internal')).toBe(false)
  })

  it('treats an unknown source as external', () => {
    expect(needsConfirmation('external', null)).toBe(true)
    expect(needsConfirmation('external', undefined)).toBe(true)
  })

  it('always asks in always mode', () => {
    expect(needsConfirmation('always', 'internal')).toBe(true)
    expect(needsConfirmation('always', 'external')).toBe(true)
  })

  it('never asks in never mode', () => {
    expect(needsConfirmation('never', 'external')).toBe(false)
    expect(needsConfirmation('never', null)).toBe(false)
  })
})
