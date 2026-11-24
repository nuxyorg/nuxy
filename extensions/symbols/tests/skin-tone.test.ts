import { describe, it, expect } from 'vitest'
import { applyTone, nextTone, stripTone, SKIN_TONES } from '../utils/skin-tone.ts'
import { loadDb } from '../utils/load.ts'
import { applyTone as buildApplyTone } from '../scripts/build-data.mjs'

const db = loadDb()
const bases = db.modifierBases

describe('skin tones', () => {
  it('a single-person emoji gets the modifier after it', () => {
    expect(applyTone('👍', 'medium', bases)).toBe('👍🏽')
    expect(applyTone('👍', 'none', bases)).toBe('👍')
  })

  it('a variation selector is replaced by the modifier', () => {
    expect(applyTone('☝️', 'light', bases)).toBe('☝🏻')
  })

  it('multi-person ZWJ sequences tone every person, not the handshake', () => {
    expect(applyTone('🧑‍🤝‍🧑', 'dark', bases)).toBe('🧑🏿‍🤝‍🧑🏿')
    expect(applyTone('👩‍❤️‍👨', 'medium-light', bases)).toBe('👩🏼‍❤️‍👨🏼')
  })

  it('emoji without tone support are left unchanged', () => {
    expect(applyTone('❤️', 'dark', bases)).toBe('❤️')
    expect(applyTone('🎉', 'dark', bases)).toBe('🎉')
  })

  it('matches the build script, which verified every toned entry against emoji-test', () => {
    const toned = db.entries.filter((e) => e.tone)
    expect(toned.length).toBeGreaterThan(300)
    for (const e of toned)
      expect(applyTone(e.char, 'dark', bases)).toBe(buildApplyTone(e.char, 0x1f3ff, bases))
  })

  it('stripTone and nextTone', () => {
    expect(stripTone('🧑🏿‍🤝‍🧑🏿')).toBe('🧑‍🤝‍🧑')
    expect(SKIN_TONES[0]).toBe('none')
    expect(nextTone('none')).toBe('light')
    expect(nextTone('dark')).toBe('none')
  })
})
