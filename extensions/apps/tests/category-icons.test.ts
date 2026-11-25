import { describe, it, expect } from 'vitest'
import { iconForSection } from '../utils/category-icons.ts'

describe('iconForSection', () => {
  it('maps sidebar sections and common XDG categories', () => {
    expect(iconForSection('favorites')).toBe('star')
    expect(iconForSection('all')).toBe('grid')
    expect(iconForSection('Development')).toBe('code')
    expect(iconForSection('Game')).toBe('gamepad')
    expect(iconForSection('Network')).toBe('globe')
    expect(iconForSection('Science')).toBe('flask')
    expect(iconForSection('InstantMessaging')).toBe('message')
    expect(iconForSection('Printing')).toBe('printer')
  })

  it('falls back to tag for unknown categories', () => {
    expect(iconForSection('TotallyMadeUp')).toBe('tag')
  })
})
