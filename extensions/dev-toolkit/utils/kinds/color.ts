import type { Conversion, Kind } from '../../types.ts'
import { plainNumber } from '../format.ts'

export const COLOR_TOOL_ID = 'com.nuxy.color-tool'

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function expand(input: string): string {
  const h = input.slice(1).toLowerCase()
  return `#${h.length <= 4 ? [...h].map((c) => c + c).join('') : h}`
}

function channels(hex: string): { r: number; g: number; b: number; a: number | null } {
  const h = hex.slice(1)
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : null }
}

function hsl(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255]
  const max = Math.max(R, G, B)
  const min = Math.min(R, G, B)
  const l = (max + min) / 2
  if (max === min) return [0, 0, Math.round(l * 100)]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === R) h = (G - B) / d + (G < B ? 6 : 0)
  else if (max === G) h = (B - R) / d + 2
  else h = (R - G) / d + 4
  return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)]
}

const alpha = (a: number | null) => (a === null ? '' : ` / ${plainNumber(a, 2)}`)

export const colorKind: Kind = {
  kind: 'color',

  detect(input) {
    return HEX.test(input) ? 0.9 : 0
  },

  conversions(input, { t }): Conversion[] {
    if (!HEX.test(input)) return []
    const full = expand(input)
    const { r, g, b, a } = channels(full)
    const [h, s, l] = hsl(r, g, b)
    return [
      {
        id: 'open',
        label: t('color.open'),
        run: () => input,
        open: { toolId: COLOR_TOOL_ID, query: input },
      },
      { id: 'rgb', label: t('color.rgb'), run: () => `rgb(${r} ${g} ${b}${alpha(a)})` },
      { id: 'hsl', label: t('color.hsl'), run: () => `hsl(${h} ${s}% ${l}%${alpha(a)})` },
      { id: 'expanded', label: t('color.expanded'), run: () => full },
    ]
  },
}
