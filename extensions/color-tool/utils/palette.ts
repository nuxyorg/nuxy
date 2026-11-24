import type { Color, FormatOptions, Harmony, HarmonyId, Shade, TailwindVersion } from '../types.ts'
import { fitChroma, toGamut, toOklch } from './convert.ts'
import { formatColor } from './format.ts'

export const SHADE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const

/** OKLCH lightness per step: the mean of the Tailwind v4 palettes. */
const SHADE_L = [0.975, 0.945, 0.89, 0.815, 0.715, 0.635, 0.555, 0.48, 0.415, 0.37, 0.265]
/** Chroma per step relative to the peak, as in the Tailwind v4 palettes. */
const SHADE_C = [0.12, 0.25, 0.45, 0.7, 0.92, 1, 1, 0.9, 0.75, 0.6, 0.42]

const map = (l: number, c: number, h: number) => fitChroma(l, c, h)

/** 11 steps from light to dark in OKLCH; the input replaces the step closest in lightness. */
export function shades(color: Color): Shade[] {
  const solid = { ...color, alpha: 1 }
  const [l, c, h] = toOklch(solid)
  let baseIndex = 0
  SHADE_L.forEach((sl, i) => {
    if (Math.abs(sl - l) < Math.abs(SHADE_L[baseIndex] - l)) baseIndex = i
  })
  const peak = c / SHADE_C[baseIndex]
  return SHADE_STEPS.map((step, i) => ({
    step,
    color: i === baseIndex ? toGamut(solid) : map(SHADE_L[i], peak * SHADE_C[i], h),
    base: i === baseIndex,
  }))
}

const HARMONY_OFFSETS: Array<[HarmonyId, number]> = [
  ['complementary', 180],
  ['analogousMinus', -30],
  ['analogousPlus', 30],
  ['triadic1', 120],
  ['triadic2', 240],
  ['split1', 150],
  ['split2', 210],
]

/** Hue rotations in OKLCH, keeping lightness and chroma (then gamut mapped). */
export function harmonies(color: Color): Harmony[] {
  const [l, c, h] = toOklch(color)
  return HARMONY_OFFSETS.map(([id, offset]) => ({
    id,
    color: map(l, c, (((h + offset) % 360) + 360) % 360),
  }))
}

export function gradient(a: Color, b: Color, opts: FormatOptions = { hexCase: 'lower' }): string {
  return `linear-gradient(in oklch, ${formatColor(a, 'hex', opts)}, ${formatColor(b, 'hex', opts)})`
}

export function exportCssVars(
  scale: Shade[],
  name: string,
  opts: FormatOptions = { hexCase: 'lower' }
): string {
  const lines = scale.map((s) => `  --${name}-${s.step}: ${formatColor(s.color, 'hex', opts)};`)
  return [':root {', ...lines, '}'].join('\n')
}

/** Tailwind v4: an `@theme` block. v3: a `theme.extend.colors` entry. */
export function exportTailwind(
  scale: Shade[],
  name: string,
  version: TailwindVersion,
  opts: FormatOptions = { hexCase: 'lower' }
): string {
  if (version === '4') {
    const lines = scale.map(
      (s) => `  --color-${name}-${s.step}: ${formatColor(s.color, 'hex', opts)};`
    )
    return ['@theme {', ...lines, '}'].join('\n')
  }
  const lines = scale.map((s) => `        ${s.step}: '${formatColor(s.color, 'hex', opts)}',`)
  return [
    '// tailwind.config.js → theme.extend.colors',
    'theme: {',
    '  extend: {',
    '    colors: {',
    `      ${name}: {`,
    ...lines,
    '      },',
    '    },',
    '  },',
    '}',
  ].join('\n')
}
