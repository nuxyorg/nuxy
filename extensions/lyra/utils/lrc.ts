import type { LyricLine, LyricWord, Lyrics } from '../types.ts'

/** How long the last line lasts when the track length is unknown (ms). */
const LAST_LINE_MS = 5000
/** Estimated singing speed for lines without word tags. */
const MS_PER_CHAR = 110
const MIN_SING_MS = 1200

const TIME = String.raw`(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?`
const LINE_TAG = new RegExp(String.raw`\[${TIME}\]`, 'y')
const WORD_TAG = new RegExp(String.raw`<${TIME}>`, 'g')
const META_TAG = /^\[([a-z]+):(.*)\]$/i

function toMs(min: string, sec: string, frac: string | undefined): number {
  const fraction = frac === undefined ? 0 : Math.round(Number(`0.${frac}`) * 1000)
  return Number(min) * 60_000 + Number(sec) * 1000 + fraction
}

/** `mm:ss`, `mm:ss.x`, `mm:ss.xx`, `mm:ss.xxx` or `mm:ss:xx` → ms; null when malformed. */
export function parseTimestamp(s: string): number | null {
  const m = new RegExp(`^${TIME}$`).exec(s.trim())
  return m ? toMs(m[1]!, m[2]!, m[3]) : null
}

/**
 * Spreads `text`'s words from `start` to `end`, weighting each by its length,
 * so long words take longer. Consecutive words touch (no gaps).
 */
function spreadWords(text: string, start: number, end: number): LyricWord[] {
  const parts = text.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return []
  const weights = parts.map((p) => p.length + 2)
  const total = weights.reduce((a, b) => a + b, 0)
  const span = Math.max(0, end - start)
  const words: LyricWord[] = []
  let acc = 0
  let prev = start
  parts.forEach((p, i) => {
    acc += weights[i]!
    const next = i === parts.length - 1 ? start + span : start + Math.round((span * acc) / total)
    words.push({ text: p, start: prev, end: next })
    prev = next
  })
  return words
}

/** Words of an enhanced-LRC body (`<mm:ss.xx>word <mm:ss.xx>word`). */
function taggedWords(body: string, start: number, end: number, offset: number): LyricWord[] {
  const segments: { text: string; at: number }[] = []
  let last = 0
  let at = start
  for (const m of body.matchAll(WORD_TAG)) {
    segments.push({ text: body.slice(last, m.index), at })
    at = toMs(m[1]!, m[2]!, m[3]) - offset
    last = m.index! + m[0].length
  }
  segments.push({ text: body.slice(last), at })

  const words: LyricWord[] = []
  let glue = false
  segments.forEach((seg, i) => {
    const segEnd = Math.max(seg.at, segments[i + 1]?.at ?? end)
    const parts = spreadWords(seg.text, seg.at, segEnd)
    if (parts.length && glue && !/^\s/.test(seg.text) && words.length) {
      // A syllable continuing the previous word ("Hel<..>lo").
      const first = parts.shift()!
      const prev = words[words.length - 1]!
      prev.text += first.text
      prev.end = first.end
    }
    words.push(...parts)
    if (seg.text) glue = !/\s$/.test(seg.text)
  })
  return words
}

function buildLine(body: string, start: number, end: number, offset: number): LyricLine {
  WORD_TAG.lastIndex = 0
  if (WORD_TAG.test(body)) {
    WORD_TAG.lastIndex = 0
    const words = taggedWords(body, start, end, offset)
    return { text: words.map((w) => w.text).join(' '), start, end, words, timing: 'word' }
  }
  const text = body.replace(/\s+/g, ' ').trim()
  const sing = Math.min(end - start, Math.max(MIN_SING_MS, text.length * MS_PER_CHAR))
  return { text, start, end, words: spreadWords(text, start, start + sing), timing: 'estimated' }
}

/**
 * Parses LRC (and enhanced LRC with `<mm:ss.xx>` word tags). Lines without a
 * timestamp make the result unsynced (`plain`). `durationMs` ends the last line.
 */
export function parseLyrics(text: string, durationMs?: number): Lyrics {
  let offset = 0
  const timed: { start: number; body: string; seq: number }[] = []
  const plain: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const starts: number[] = []
    let bodyStart = 0
    LINE_TAG.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = LINE_TAG.exec(line))) {
      starts.push(toMs(m[1]!, m[2]!, m[3]))
      bodyStart = LINE_TAG.lastIndex
    }
    if (starts.length === 0) {
      const meta = META_TAG.exec(line)
      if (meta) {
        if (meta[1]!.toLowerCase() === 'offset' && isFinite(Number(meta[2]))) {
          offset = Number(meta[2])
        }
        continue
      }
      plain.push(line)
      continue
    }
    const body = line.slice(bodyStart)
    for (const start of starts) timed.push({ start, body, seq: timed.length })
  }
  if (timed.length === 0) return { synced: false, lines: [], plain }

  timed.sort((a, b) => a.start - b.start || a.seq - b.seq)
  const lines = timed.map((t, i) => {
    const start = Math.max(0, t.start - offset)
    const next = timed[i + 1]
    const end = next
      ? Math.max(start, next.start - offset)
      : Math.max(start, durationMs ?? start + LAST_LINE_MS)
    return buildLine(t.body, start, end, offset)
  })
  return { synced: true, lines, plain: [] }
}
