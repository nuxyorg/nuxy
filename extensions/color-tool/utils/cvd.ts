// cspell:words Machado Fernandes Oliveira
import type { Color, CvdType } from '../types.ts'
import { clip, fromLinearRgb, toGamut, toLinear } from './convert.ts'

export const CVD_TYPES: CvdType[] = ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia']

type Mat3 = [[number, number, number], [number, number, number], [number, number, number]]

/** Machado, Oliveira & Fernandes (2009), severity 1.0, applied to linear sRGB. */
const MACHADO: Record<Exclude<CvdType, 'achromatopsia'>, Mat3> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
}

/** The color as seen with a color-vision deficiency (in sRGB). */
export function simulate(c: Color, type: CvdType): Color {
  const [r, g, b] = toLinear(clip(toGamut(c)))
  if (type === 'achromatopsia') {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return clip(fromLinearRgb(y, y, y, c.alpha))
  }
  const m = MACHADO[type]
  const out = m.map((row) => row[0] * r + row[1] * g + row[2] * b) as [number, number, number]
  return clip(fromLinearRgb(...out, c.alpha))
}
