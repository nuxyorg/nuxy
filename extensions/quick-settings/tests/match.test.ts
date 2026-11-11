// cspell:words bildirim dengeli etme gece GECE isigi IŞIĞI karanlık kilit mikrofon performans rahatsız tasarruf ucak uçak Uçak yüksek ışığı
import { describe, it, expect } from 'vitest'
import { matchInline, normalize } from '../utils/match.ts'

describe('normalize', () => {
  it('folds Turkish diacritics and case', () => {
    expect(normalize('  GECE IŞIĞI ')).toBe('gece isigi')
    expect(normalize('Uçak')).toBe('ucak')
  })
})

describe('matchInline', () => {
  it('ignores short or unrelated text', () => {
    expect(matchInline('')).toEqual([])
    expect(matchInline('a')).toEqual([])
    expect(matchInline('firefox')).toEqual([])
  })

  it.each([
    ['gece ışığı', 'nightLight'],
    ['night light', 'nightLight'],
    ['night', 'nightLight'],
    ['rahatsız etme', 'dnd'],
    ['dnd', 'dnd'],
    ['bildirim', 'dnd'],
    ['karanlık', 'darkStyle'],
    ['dark', 'darkStyle'],
    ['uçak', 'airplane'],
    ['airplane', 'airplane'],
    ['bluetooth', 'bluetooth'],
    ['blue', 'bluetooth'],
    ['bt', 'bluetooth'],
    ['kilit', 'idleLock'],
  ])('%s → toggle %s', (text, id) => {
    expect(matchInline(text)).toContainEqual({ kind: 'toggle', id })
  })

  it('matches power profiles by name and the generic keyword', () => {
    expect(matchInline('performans')).toEqual([{ kind: 'power', profile: 'performance' }])
    expect(matchInline('dengeli')).toEqual([{ kind: 'power', profile: 'balanced' }])
    expect(matchInline('tasarruf')).toEqual([{ kind: 'power', profile: 'power-saver' }])
    expect(matchInline('power mode')).toEqual([{ kind: 'power', profile: null }])
  })

  it('parses volume with an optional number', () => {
    expect(matchInline('ses 40')).toEqual([{ kind: 'volume', target: 'sink', percent: 40 }])
    expect(matchInline('volume 75%')).toEqual([{ kind: 'volume', target: 'sink', percent: 75 }])
    expect(matchInline('ses')).toEqual([{ kind: 'volume', target: 'sink', percent: null }])
    expect(matchInline('mic 10')).toEqual([{ kind: 'volume', target: 'source', percent: 10 }])
    expect(matchInline('mikrofon')).toEqual([{ kind: 'volume', target: 'source', percent: null }])
    expect(matchInline('ses 900')).toEqual([])
    expect(matchInline('ses yüksek')).toEqual([])
  })

  it('keeps the original Wi-Fi argument text', () => {
    expect(matchInline('wifi')).toEqual([{ kind: 'wifi', arg: '' }])
    expect(matchInline('wifi Ev Ağı')).toEqual([{ kind: 'wifi', arg: 'Ev Ağı' }])
    expect(matchInline('Wi-Fi nexus')).toEqual([{ kind: 'wifi', arg: 'nexus' }])
  })
})
