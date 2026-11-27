import { describe, it, expect } from 'vitest'
import { reservedBytes, usedPct, usedShare } from '../utils/format.ts'

// /home on ext4: 853.4 GB, 772.7 GB used, 37.2 GB free, the rest reserved for root.
const HOME = { size: 853412118528, used: 772737372160, avail: 37248548864 }

describe('usedShare', () => {
  it('is used of what the user can fill, as df reports it (root-reserved blocks left out)', () => {
    expect(usedShare(HOME)).toBeCloseTo(772737372160 / (772737372160 + 37248548864), 6)
  })

  it('is 0 for an empty or unknown filesystem', () => {
    expect(usedShare({ size: 0, used: 0, avail: 0 })).toBe(0)
  })
})

describe('usedPct', () => {
  it('rounds up like df, so it matches df and PC Health (95.4 % → 96)', () => {
    expect(usedPct(HOME)).toBe(96)
    expect(usedPct({ size: 100, used: 50, avail: 50 })).toBe(50)
    expect(usedPct({ size: 0, used: 0, avail: 0 })).toBe(0)
  })
})

describe('reservedBytes', () => {
  it('is what neither used nor free covers (ext4 reserves ~5 % for root)', () => {
    expect(reservedBytes(HOME)).toBe(853412118528 - 772737372160 - 37248548864)
  })

  it('is never negative (btrfs and others can report more than the size)', () => {
    expect(reservedBytes({ size: 100, used: 80, avail: 30 })).toBe(0)
  })
})
