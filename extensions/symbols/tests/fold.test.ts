// cspell:words isaret işaret İŞARET ışık isik
import { describe, it, expect } from 'vitest'
import { fold } from '../utils/fold.ts'

describe('fold', () => {
  it('lowercases and folds Turkish dotted and dotless i', () => {
    expect(fold('İşaret')).toBe('isaret')
    expect(fold('İŞARET')).toBe('isaret')
    expect(fold('ışık')).toBe('isik')
    expect(fold('ISIK')).toBe('isik')
    expect(fold('işaret')).toBe(fold('isaret'))
  })

  it('removes Latin diacritics', () => {
    expect(fold('çizgi')).toBe('cizgi')
    expect(fold('üst simge')).toBe('ust simge')
    expect(fold('café')).toBe('cafe')
  })

  it('collapses whitespace and treats hyphens between letters as spaces', () => {
    expect(fold('  right-pointing   arrow ')).toBe('right pointing arrow')
    expect(fold('heart_eyes')).toBe('heart eyes')
    expect(fold('+1')).toBe('+1')
    expect(fold('-1')).toBe('-1')
  })

  it('folds width and kana: fullwidth Latin, half-width katakana, hiragana', () => {
    expect(fold('ＯＫ')).toBe('ok')
    expect(fold('ﾊｰﾄ')).toBe('ハート')
    expect(fold('はーと')).toBe('ハート')
  })

  it('keeps Japanese voiced marks distinct', () => {
    expect(fold('ガ')).not.toBe(fold('カ'))
  })
})
