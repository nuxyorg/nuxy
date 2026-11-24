import type { PaletteColor, Pixels } from '../types.ts'
import { fromOklab, toOklab } from './convert.ts'
import { formatColor } from './format.ts'

/** The image is sampled at most this many pixels per side. */
export const MAX_SIDE = 128
const K = 8
const MAX_ITERATIONS = 24
/** Clusters closer than this (ΔE OK, ×100 = 3) are merged. */
const MERGE_DISTANCE = 0.03
/** Pixels with less alpha are skipped. */
const MIN_ALPHA = 128
const SEED = 0x5eed

type Point = [number, number, number]

/** mulberry32: a fixed-seed PRNG so the palette is stable. */
function prng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const dist2 = (a: Point, b: Point) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/** Distinct colors of a ≤ 128 px nearest-neighbour sample, with their counts, in OKLab. */
function sample(p: Pixels): { points: Point[]; weights: number[]; total: number } {
  const counts = new Map<number, number>()
  const scale = Math.max(p.width, p.height) / MAX_SIDE
  const step = Math.max(1, scale)
  const w = Math.max(1, Math.round(p.width / step))
  const h = Math.max(1, Math.round(p.height / step))
  if (!p.width || !p.height) return { points: [], weights: [], total: 0 }
  for (let sy = 0; sy < h; sy++) {
    const y = Math.min(p.height - 1, Math.floor((sy + 0.5) * (p.height / h)))
    for (let sx = 0; sx < w; sx++) {
      const x = Math.min(p.width - 1, Math.floor((sx + 0.5) * (p.width / w)))
      const o = (y * p.width + x) * p.channels
      if (p.channels === 4 && p.data[o + 3] < MIN_ALPHA) continue
      const key = (p.data[o] << 16) | (p.data[o + 1] << 8) | p.data[o + 2]
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const points: Point[] = []
  const weights: number[] = []
  let total = 0
  for (const [key, n] of counts) {
    points.push(
      toOklab({ r: (key >> 16) / 255, g: ((key >> 8) & 255) / 255, b: (key & 255) / 255, alpha: 1 })
    )
    weights.push(n)
    total += n
  }
  return { points, weights, total }
}

/** k-means++ seeding, weighted by pixel count. Stops early when every point is a center. */
function seed(points: Point[], weights: number[], next: () => number): Point[] {
  const pick = (scores: number[]) => {
    const sum = scores.reduce((a, b) => a + b, 0)
    let r = next() * sum
    for (let i = 0; i < scores.length; i++) {
      r -= scores[i]
      if (r <= 0 && scores[i] > 0) return i
    }
    return scores.findLastIndex((s) => s > 0)
  }
  const centers: Point[] = [points[pick(weights)]]
  const best = points.map((p) => dist2(p, centers[0]))
  while (centers.length < K) {
    const scores = best.map((d, i) => d * weights[i])
    if (scores.every((s) => s <= 1e-12)) break
    const c = points[pick(scores)]
    centers.push(c)
    for (let i = 0; i < points.length; i++) best[i] = Math.min(best[i], dist2(points[i], c))
  }
  return centers
}

/**
 * The dominant colors of an image: k-means (k = 8) in OKLab with k-means++ seeding and a
 * fixed seed, ordered by population, near-duplicates (ΔE < 3) merged. At most 8 colors.
 */
export function extractPalette(pixels: Pixels): PaletteColor[] {
  const { points, weights, total } = sample(pixels)
  if (!points.length) return []
  let centers = seed(points, weights, prng(SEED))
  const assign = new Array<number>(points.length).fill(0)
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let changed = false
    for (let i = 0; i < points.length; i++) {
      let bi = 0
      let bd = Infinity
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(points[i], centers[c])
        if (d < bd) {
          bd = d
          bi = c
        }
      }
      if (assign[i] !== bi) changed = true
      assign[i] = bi
    }
    const sums = centers.map(() => [0, 0, 0, 0])
    for (let i = 0; i < points.length; i++) {
      const s = sums[assign[i]]
      const w = weights[i]
      s[0] += points[i][0] * w
      s[1] += points[i][1] * w
      s[2] += points[i][2] * w
      s[3] += w
    }
    centers = centers.map((c, k) =>
      sums[k][3] ? [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]] : c
    )
    if (!changed && iter > 0) break
  }
  const clusters = centers
    .map((center, k) => ({
      center,
      weight: assign.reduce((n, a, i) => (a === k ? n + weights[i] : n), 0),
    }))
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight)

  const merged: Array<{ center: Point; weight: number }> = []
  for (const c of clusters) {
    const near = merged.find((m) => Math.sqrt(dist2(m.center, c.center)) < MERGE_DISTANCE)
    if (!near) {
      merged.push({ center: [...c.center], weight: c.weight })
      continue
    }
    const w = near.weight + c.weight
    near.center = near.center.map((v, i) => (v * near.weight + c.center[i] * c.weight) / w) as Point
    near.weight = w
  }
  return merged
    .sort((a, b) => b.weight - a.weight)
    .map((m) => ({
      hex: formatColor(fromOklab(...m.center), 'hex'),
      share: Math.round((m.weight / total) * 1000) / 1000,
    }))
}
