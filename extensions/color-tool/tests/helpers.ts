import { flattenTranslations, interpolate, selectPlural } from '@nuxyorg/core'
import en from '../locales/en.json'
import type { Color, Translate } from '../types.ts'

const flat = flattenTranslations(en)

/** The English translator, as the kernel would build it. */
export const t: Translate = (key, vars, count) => {
  const template =
    (count === undefined ? undefined : selectPlural(flat, key, count, 'en')) ?? flat[key] ?? key
  return vars ? interpolate(template, vars) : template
}

export function rgb255(r: number, g: number, b: number, alpha = 1): Color {
  return { r: r / 255, g: g / 255, b: b / 255, alpha }
}

/** A small deterministic PRNG for property tests. */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = s
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

export function randomColors(n: number, seed = 7): Color[] {
  const next = rng(seed)
  return Array.from({ length: n }, () =>
    rgb255(Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256))
  )
}

/** Largest channel difference in 0…255 units. */
export function channelDiff(a: Color, b: Color): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) * 255
}
