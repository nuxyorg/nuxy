// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { OMNI_ROW_TIERS, nextOmniRows, omniCaretOwnsArrow } from '../utils/omni-input-rows.ts'

const W = 400

describe('nextOmniRows', () => {
  it('stays one row while the text fits', () => {
    expect(nextOmniRows({ rows: 1, textWidth: 399, fieldWidth: W, wrappedLines: 1 })).toBe(1)
  })

  it('snaps from one row straight to the first expanded tier, not to two rows', () => {
    expect(nextOmniRows({ rows: 1, textWidth: 401, fieldWidth: W, wrappedLines: 2 })).toBe(
      OMNI_ROW_TIERS[1]
    )
  })

  it('jumps to the tallest tier once the text outgrows the first one', () => {
    const [, mid, max] = OMNI_ROW_TIERS
    expect(nextOmniRows({ rows: mid, textWidth: 2000, fieldWidth: W, wrappedLines: mid })).toBe(mid)
    expect(nextOmniRows({ rows: mid, textWidth: 2400, fieldWidth: W, wrappedLines: mid + 1 })).toBe(
      max
    )
    expect(nextOmniRows({ rows: max, textWidth: 9000, fieldWidth: W, wrappedLines: 30 })).toBe(max)
  })

  it('does not collapse right at the threshold (hysteresis)', () => {
    const mid = OMNI_ROW_TIERS[1]
    expect(nextOmniRows({ rows: mid, textWidth: 399, fieldWidth: W, wrappedLines: 1 })).toBe(mid)
    expect(nextOmniRows({ rows: mid, textWidth: 300, fieldWidth: W, wrappedLines: 1 })).toBe(mid)
  })

  it('collapses back to one row once the text is well inside the width', () => {
    const mid = OMNI_ROW_TIERS[1]
    expect(nextOmniRows({ rows: mid, textWidth: 270, fieldWidth: W, wrappedLines: 1 })).toBe(1)
    expect(
      nextOmniRows({ rows: OMNI_ROW_TIERS[2], textWidth: 0, fieldWidth: W, wrappedLines: 1 })
    ).toBe(1)
  })

  it('stays one row when the width is unknown', () => {
    expect(nextOmniRows({ rows: 1, textWidth: 500, fieldWidth: 0, wrappedLines: 3 })).toBe(1)
  })
})

describe('omniCaretOwnsArrow', () => {
  function field(value: string, caret: number, multiline = true) {
    const el = document.createElement('textarea')
    el.value = value
    el.wrap = multiline ? 'soft' : 'off'
    el.setSelectionRange(caret, caret)
    return el
  }
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
    ({ key: k, ctrlKey: false, altKey: false, metaKey: false, ...mods }) as KeyboardEvent

  it('lets the caret move through a wrapped query', () => {
    expect(omniCaretOwnsArrow(field('long text', 4), key('ArrowUp'))).toBe(true)
    expect(omniCaretOwnsArrow(field('long text', 4), key('ArrowDown'))).toBe(true)
  })

  it('hands ArrowDown to the list once the caret is at the end', () => {
    expect(omniCaretOwnsArrow(field('long text', 9), key('ArrowDown'))).toBe(false)
  })

  it('hands ArrowUp on once the caret is at the start', () => {
    expect(omniCaretOwnsArrow(field('long text', 0), key('ArrowUp'))).toBe(false)
  })

  it('leaves a one-row query and modified arrows to the shell', () => {
    expect(omniCaretOwnsArrow(field('long text', 4, false), key('ArrowDown'))).toBe(false)
    expect(omniCaretOwnsArrow(field('long text', 4), key('ArrowDown', { ctrlKey: true }))).toBe(
      false
    )
    expect(omniCaretOwnsArrow(field('long text', 4), key('ArrowLeft'))).toBe(false)
    expect(omniCaretOwnsArrow(null, key('ArrowDown'))).toBe(false)
  })
})
