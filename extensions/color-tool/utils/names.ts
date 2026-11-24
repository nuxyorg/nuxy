import type { Color, NamedMatch, TailwindVersion } from '../types.ts'
import { deltaEOK, fromOklch } from './convert.ts'
import { CSS_NAMES } from './css-names.ts'
import { TAILWIND_SHADES, TAILWIND_V3, TAILWIND_V4 } from './tailwind-data.ts'

export { CSS_NAMES }

export function hexToColor(hex: string): Color {
  const h = hex.replace(/^#/, '')
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
  return { r: n(0), g: n(2), b: n(4), alpha: h.length === 8 ? n(6) : 1 }
}

export function cssColor(name: string): Color | null {
  const key = name.toLowerCase()
  if (!Object.hasOwn(CSS_NAMES, key)) return null
  const c = hexToColor(CSS_NAMES[key])
  return key === 'transparent' ? { ...c, alpha: 0 } : c
}

function shadeColor(family: string, index: number, version: TailwindVersion): Color {
  if (version === '3') return hexToColor(TAILWIND_V3[family].split(' ')[index])
  const [l, c, h] = TAILWIND_V4[family].split(',')[index].split(' ').map(Number)
  return fromOklch(l, c, h)
}

/** `orange-500` in the chosen palette version, or null. */
export function tailwindColor(name: string, version: TailwindVersion): Color | null {
  const m = /^([a-z]+)-(\d{2,3})$/.exec(name.toLowerCase())
  if (!m) return null
  const table = version === '3' ? TAILWIND_V3 : TAILWIND_V4
  const index = (TAILWIND_SHADES as readonly number[]).indexOf(Number(m[2]))
  if (!Object.hasOwn(table, m[1]) || index < 0) return null
  return shadeColor(m[1], index, version)
}

interface Entry {
  name: string
  color: Color
}

let cssEntries: Entry[] | null = null
const tailwindEntries = new Map<TailwindVersion, Entry[]>()

function nearest(c: Color, entries: Entry[]): NamedMatch {
  let best = entries[0]
  let bestE = Infinity
  for (const e of entries) {
    const d = deltaEOK(c, e.color)
    if (d < bestE) {
      bestE = d
      best = e
    }
  }
  return { name: best.name, color: best.color, deltaE: Math.round(bestE * 1000) / 10 }
}

export function nearestCss(c: Color): NamedMatch {
  cssEntries ??= Object.keys(CSS_NAMES)
    .filter((n) => n !== 'transparent')
    .map((name) => ({ name, color: cssColor(name)! }))
  return nearest({ ...c, alpha: 1 }, cssEntries)
}

export function nearestTailwind(c: Color, version: TailwindVersion): NamedMatch {
  let entries = tailwindEntries.get(version)
  if (!entries) {
    const table = version === '3' ? TAILWIND_V3 : TAILWIND_V4
    entries = Object.keys(table).flatMap((family) =>
      TAILWIND_SHADES.map((step, i) => ({
        name: `${family}-${step}`,
        color: shadeColor(family, i, version),
      }))
    )
    tailwindEntries.set(version, entries)
  }
  return nearest({ ...c, alpha: 1 }, entries)
}
