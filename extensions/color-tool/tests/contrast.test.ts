import { describe, it, expect } from 'vitest'
import { apca, contrastRatio, luminance, ratioText, wcagLevels } from '../utils/contrast.ts'
import { rgb255 } from './helpers.ts'

const WHITE = rgb255(255, 255, 255)
const BLACK = rgb255(0, 0, 0)
const gray = (v: number) => rgb255(v, v, v)

describe('WCAG 2.2 contrast', () => {
  it('relative luminance', () => {
    expect(luminance(WHITE)).toBe(1)
    expect(luminance(BLACK)).toBe(0)
    expect(luminance(rgb255(255, 0, 0))).toBeCloseTo(0.2126, 4)
  })

  it.each([
    [WHITE, BLACK, 21],
    [gray(0x77), WHITE, 4.48],
    [gray(0x76), WHITE, 4.54],
    [rgb255(0x9c, 0xa3, 0xaf), WHITE, 2.54],
    [rgb255(0x6b, 0x72, 0x80), WHITE, 4.83],
    [rgb255(0, 0, 255), WHITE, 8.59],
    [rgb255(255, 0, 0), WHITE, 3.998],
  ])('published pair %#', (fg, bg, expected) => {
    expect(contrastRatio(fg, bg)).toBeCloseTo(expected, 2)
    expect(contrastRatio(bg, fg)).toBeCloseTo(expected, 2)
  })

  it('a translucent foreground is blended over the background first', () => {
    expect(contrastRatio(rgb255(0, 0, 0, 0), WHITE)).toBeCloseTo(1, 5)
    expect(contrastRatio(rgb255(0, 0, 0, 0.5), WHITE)).toBeCloseTo(
      contrastRatio(gray(128), WHITE),
      1
    )
  })

  it('levels: AA 4.5 / large 3, AAA 7 / large 4.5', () => {
    expect(wcagLevels(4.49)).toEqual({
      aaNormal: false,
      aaLarge: true,
      aaaNormal: false,
      aaaLarge: false,
    })
    expect(wcagLevels(7)).toEqual({
      aaNormal: true,
      aaLarge: true,
      aaaNormal: true,
      aaaLarge: true,
    })
    expect(wcagLevels(2.9).aaLarge).toBe(false)
  })

  it('the ratio text never rounds a failing ratio up to a passing one', () => {
    expect(ratioText(4.4999)).toBe('4.49 : 1')
    expect(ratioText(21)).toBe('21 : 1')
    expect(ratioText(4.5)).toBe('4.5 : 1')
  })
})

describe('APCA 0.0.98G', () => {
  // Reference values from the apca-w3 README.
  it.each([
    [gray(0x88), WHITE, 63.056469930209424],
    [WHITE, gray(0x88), -68.54146436644962],
    [BLACK, gray(0xaa), 58.146262578561334],
    [gray(0xaa), BLACK, -56.24113336839742],
  ])('text %# matches the reference implementation', (text, bg, expected) => {
    expect(apca(text, bg)).toBeCloseTo(expected, 6)
  })

  it('is 0 for identical colors and for very low contrast', () => {
    expect(apca(WHITE, WHITE)).toBe(0)
    expect(apca(gray(0xfe), WHITE)).toBe(0)
  })

  it('black on white and white on black', () => {
    expect(apca(BLACK, WHITE)).toBeCloseTo(106.04, 1)
    expect(apca(WHITE, BLACK)).toBeCloseTo(-107.88, 1)
  })
})
