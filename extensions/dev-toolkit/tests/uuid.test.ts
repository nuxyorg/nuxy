// cspell:words NDEKTSV RRFFQ
import { describe, it, expect } from 'vitest'
import { uuidKind, uuidTimestamp, ulidTimestamp } from '../utils/kinds/uuid.ts'
import { generateUuidV7, generateUlid } from '../utils/kinds/generate.ts'
import { find, ids, value } from './helpers.ts'

const V1 = 'c232ab00-9414-11ec-b3c8-9f6bdeced846' // 2022-02-22T19:22:22Z (RFC 9562 example)
const V6 = '1ec9414c-232a-6b00-b3c8-9f6bdeced846' // same instant
const V7 = '017f22e2-79b0-7cc3-98c4-dc0c0c07398f' // 2022-02-22T19:22:22Z
const V4 = '919108f7-52d1-4320-9bac-f847db4148a8'
const ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV' // 2016-07-30T23:54:10.259Z

describe('uuid kind', () => {
  it('scores canonical UUIDs 0.97 and ULIDs 0.85', () => {
    expect(uuidKind.detect(V4)).toBe(0.97)
    expect(uuidKind.detect(V4.toUpperCase())).toBe(0.97)
    expect(uuidKind.detect(ULID)).toBe(0.85)
    expect(uuidKind.detect('not-a-uuid')).toBe(0)
    expect(uuidKind.detect('81ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(0)
  })

  it('reads v1, v6 and v7 timestamps', () => {
    expect(uuidTimestamp(V1)).toBe(Date.UTC(2022, 1, 22, 19, 22, 22))
    expect(uuidTimestamp(V6)).toBe(Date.UTC(2022, 1, 22, 19, 22, 22))
    expect(uuidTimestamp(V7)).toBe(Date.UTC(2022, 1, 22, 19, 22, 22))
    expect(uuidTimestamp(V4)).toBeNull()
    expect(ulidTimestamp(ULID)).toBe(1469922850259)
  })

  it('shows version, variant and timestamp', async () => {
    expect(ids(uuidKind, V7)).toEqual([
      'summary',
      'version',
      'variant',
      'timestamp',
      'lower',
      'upper',
      'compact',
    ])
    expect(await value(uuidKind, V7, 'version')).toBe('Version 7 (Unix time)')
    expect(await value(uuidKind, V7, 'variant')).toBe('RFC 9562')
    expect(await value(uuidKind, V7, 'timestamp')).toBe('2022-02-22T19:22:22.000Z')
    expect(await value(uuidKind, V7, 'compact')).toBe('017f22e279b07cc398c4dc0c0c07398f')
    expect(ids(uuidKind, V4)).not.toContain('timestamp')
  })

  it('summary is the inline answer', async () => {
    expect(find(uuidKind, V4, 'summary').inline).toBe(true)
    expect(await value(uuidKind, V4, 'summary')).toBe('UUID v4 · random')
    expect(await value(uuidKind, V7, 'summary')).toBe('UUID v7 · 2022-02-22T19:22:22.000Z')
    expect(await value(uuidKind, '00000000-0000-0000-0000-000000000000', 'summary')).toBe(
      'Nil UUID'
    )
    expect(await value(uuidKind, ULID, 'summary')).toBe('ULID · 2016-07-30T23:54:10.259Z')
  })

  it('round-trips generated v7 UUIDs and ULIDs', () => {
    const now = Date.UTC(2026, 10, 24, 10)
    expect(uuidTimestamp(generateUuidV7(now))).toBe(now)
    expect(ulidTimestamp(generateUlid(now))).toBe(now)
    expect(uuidKind.detect(generateUuidV7(now))).toBe(0.97)
    expect(uuidKind.detect(generateUlid(now))).toBe(0.85)
  })
})
