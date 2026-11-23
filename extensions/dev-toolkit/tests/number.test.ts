import { describe, it, expect } from 'vitest'
import { numberKind, parseInteger } from '../utils/kinds/number.ts'
import { find, ids, value } from './helpers.ts'

describe('number kind', () => {
  it('parses decimal, hex, binary and octal as BigInt', () => {
    expect(parseInteger('500')).toBe(500n)
    expect(parseInteger('0x1F4')).toBe(500n)
    expect(parseInteger('0b111110100')).toBe(500n)
    expect(parseInteger('0o764')).toBe(500n)
    expect(parseInteger('-12')).toBe(-12n)
    expect(parseInteger('1_000_000')).toBe(1_000_000n)
    expect(parseInteger('0xFFFFFFFFFFFFFFFFFF')).toBe(0xffffffffffffffffffn)
    expect(parseInteger('0x')).toBeNull()
    expect(parseInteger('12.5')).toBeNull()
    expect(parseInteger('0b102')).toBeNull()
  })

  it('scores prefixed numbers 0.95 and plain decimals 0.5', () => {
    expect(numberKind.detect('0x1F4')).toBe(0.95)
    expect(numberKind.detect('0b1010')).toBe(0.95)
    expect(numberKind.detect('42')).toBe(0.5)
    expect(numberKind.detect('1234567890')).toBe(0.5)
    expect(numberKind.detect('2+2')).toBe(0)
  })

  it('converts between bases and to bytes', async () => {
    expect(ids(numberKind, '1048576')).toEqual(['hex', 'binary', 'octal', 'bytes'])
    expect(ids(numberKind, '0x1F4')).toEqual(['decimal', 'binary', 'octal', 'bytes'])
    expect(await value(numberKind, '0x1F4', 'decimal')).toBe('500')
    expect(await value(numberKind, '500', 'hex')).toBe('0x1f4')
    expect(await value(numberKind, '500', 'binary')).toBe('0b1_1111_0100')
    expect(await value(numberKind, '500', 'octal')).toBe('0o764')
    expect(await value(numberKind, '1048576', 'bytes')).toBe('1 MiB · 1.05 MB')
    expect(await value(numberKind, '1000', 'bytes')).toBe('1000 B · 1 kB')
    expect(await value(numberKind, '-255', 'hex')).toBe('-0xff')
  })

  it('answers hex inline with the decimal value', () => {
    expect(find(numberKind, '0x1F4', 'decimal').inline).toBe(true)
  })

  it('bytes are skipped for negatives', () => {
    expect(ids(numberKind, '-5')).not.toContain('bytes')
  })
})
