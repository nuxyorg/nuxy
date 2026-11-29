/* cspell:ignore yönetici yonetici dakika saat */
import { describe, it, expect } from 'vitest'
import { parseCommand, parseMinutes } from '../utils/parse.ts'

describe('parseMinutes', () => {
  it('reads plain minutes and minute units', () => {
    expect(parseMinutes('15')).toBe(15)
    expect(parseMinutes(' 5m ')).toBe(5)
    expect(parseMinutes('10 min')).toBe(10)
    expect(parseMinutes('20dk')).toBe(20)
    expect(parseMinutes('30 dakika')).toBe(30)
    expect(parseMinutes('45分')).toBe(45)
  })

  it('reads hours', () => {
    expect(parseMinutes('1h')).toBe(60)
    expect(parseMinutes('2 saat')).toBe(120)
    expect(parseMinutes('1sa')).toBe(60)
  })

  it('returns null for empty, junk or out-of-range input', () => {
    expect(parseMinutes('')).toBeNull()
    expect(parseMinutes('abc')).toBeNull()
    expect(parseMinutes('0')).toBeNull()
    expect(parseMinutes('241')).toBeNull()
    expect(parseMinutes('5h')).toBeNull()
    expect(parseMinutes('1.5')).toBeNull()
  })
})

describe('parseCommand', () => {
  it('matches the keyword alone or with a length', () => {
    expect(parseCommand('sudo')).toEqual({ minutes: null })
    expect(parseCommand('sudo 15')).toEqual({ minutes: 15 })
    expect(parseCommand('admin 1h')).toEqual({ minutes: 60 })
    expect(parseCommand('Yönetici 10dk')).toEqual({ minutes: 10 })
    expect(parseCommand('yonetici')).toEqual({ minutes: null })
  })

  it('ignores other text and bad lengths', () => {
    expect(parseCommand('sudoku')).toBeNull()
    expect(parseCommand('sudo rm -rf /')).toBeNull()
    expect(parseCommand('sudo 999')).toBeNull()
    expect(parseCommand('hello')).toBeNull()
  })
})
