import type { Conversion, Kind } from '../../types.ts'
import { plainNumber } from '../format.ts'

export type DurationForm = 'iso' | 'units' | 'clock' | 'shortClock'

const S = 1000
const M = 60 * S
const H = 60 * M
const D = 24 * H
const W = 7 * D

const NUM = '(\\d+(?:\\.\\d+)?)'
const ISO = new RegExp(`^P(?:${NUM}W)?(?:${NUM}D)?(?:T(?:${NUM}H)?(?:${NUM}M)?(?:${NUM}S)?)?$`, 'i')
const UNIT_PART = /(\d+(?:\.\d+)?)\s*(ms|d|h|m|s)/gy
const UNIT_SIZE: Record<string, number> = { ms: 1, s: S, m: M, h: H, d: D }
const CLOCK = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/

/** Milliseconds of `PT1H30M`, `90m`, `1h 30m`, `1:30:00` or `1:30` (m:ss). */
export function parseDuration(input: string): { ms: number; form: DurationForm } | null {
  const s = input.trim()
  if (!s) return null
  const iso = ISO.exec(s)
  if (iso) {
    if (/T$/i.test(s) || s.toUpperCase() === 'P') return null
    const [, w, d, h, m, sec] = iso.map((x) => (x === undefined ? 0 : Number(x)))
    return { ms: Math.round(w * W + d * D + h * H + m * M + sec * S), form: 'iso' }
  }
  const clock = CLOCK.exec(s)
  if (clock) {
    const [, a, b, c] = clock
    return c === undefined
      ? { ms: (Number(a) * 60 + Number(b)) * S, form: 'shortClock' }
      : { ms: ((Number(a) * 60 + Number(b)) * 60 + Number(c)) * S, form: 'clock' }
  }
  if (!/^\d/.test(s)) return null
  let total = 0
  let end = 0
  UNIT_PART.lastIndex = 0
  for (;;) {
    while (s[end] === ' ') end++
    UNIT_PART.lastIndex = end
    const m = UNIT_PART.exec(s)
    if (!m) break
    total += Number(m[1]) * UNIT_SIZE[m[2]]
    end = UNIT_PART.lastIndex
  }
  return end === s.length && end > 0 ? { ms: Math.round(total), form: 'units' } : null
}

function parts(ms: number) {
  const d = Math.floor(ms / D)
  const h = Math.floor((ms % D) / H)
  const m = Math.floor((ms % H) / M)
  const s = (ms % M) / S
  return { d, h, m, s }
}

export function toIso(ms: number): string {
  const { d, h, m, s } = parts(ms)
  const time = `${h ? `${h}H` : ''}${m ? `${m}M` : ''}${s ? `${plainNumber(s, 3)}S` : ''}`
  if (!d && !time) return 'PT0S'
  return `P${d ? `${d}D` : ''}${time ? `T${time}` : ''}`
}

export function toHuman(ms: number): string {
  const { d, h, m, s } = parts(ms)
  const out = [d && `${d}d`, h && `${h}h`, m && `${m}m`, s && `${plainNumber(s, 3)}s`].filter(
    Boolean
  )
  return out.length ? out.join(' ') : '0s'
}

export function toClock(ms: number): string {
  const totalSeconds = Math.floor(ms / S)
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const SCORE: Record<DurationForm, number> = { iso: 0.9, units: 0.75, clock: 0.7, shortClock: 0.5 }

export const durationKind: Kind = {
  kind: 'duration',

  detect(input) {
    if (input.length > 64) return 0
    const parsed = parseDuration(input)
    return parsed ? SCORE[parsed.form] : 0
  },

  conversions(input, { t }): Conversion[] {
    const parsed = parseDuration(input)
    if (!parsed) return []
    const { ms } = parsed
    return [
      { id: 'iso', label: t('duration.iso'), run: () => toIso(ms) },
      { id: 'human', label: t('duration.human'), run: () => toHuman(ms) },
      { id: 'clock', label: t('duration.clock'), run: () => toClock(ms) },
      { id: 'seconds', label: t('duration.seconds'), run: () => plainNumber(ms / S, 3) },
      { id: 'ms', label: t('duration.ms'), run: () => String(ms) },
      { id: 'minutes', label: t('duration.minutes'), run: () => plainNumber(ms / M, 3) },
    ]
  },
}
