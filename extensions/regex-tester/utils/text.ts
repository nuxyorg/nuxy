import type { Match } from '../types.ts'

/** 1-based line and column of a UTF-16 offset. */
export function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1
  let lineStart = 0
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) {
    line++
    lineStart = i + 1
  }
  return { line, col: offset - lineStart + 1 }
}

/** Spaces, tabs and line breaks made visible (match list). */
export function visibleWhitespace(s: string): string {
  return s.replace(/ /g, '·').replace(/\t/g, '→').replace(/\n/g, '↵').replace(/\r/g, '␍')
}

/** Line break marker while the omnibar edits the test text (Ctrl+E). */
export const LINE_MARK = '⏎'

export function toOmnibar(text: string): string {
  return text.replace(/\r?\n/g, LINE_MARK)
}

export function fromOmnibar(value: string): string {
  return value.split(LINE_MARK).join('\n')
}

/** Maps code point offsets (Python) to UTF-16 offsets. */
export function codePointToUtf16(text: string): (cp: number) => number {
  const map: number[] = [0]
  let u = 0
  for (const ch of text) {
    u += ch.length
    map.push(u)
  }
  return (cp) => map[Math.max(0, Math.min(cp, map.length - 1))]
}

/** Maps UTF-8 byte offsets (Go, grep) to UTF-16 offsets. */
export function byteToUtf16(text: string): (byte: number) => number {
  const map = new Map<number, number>([[0, 0]])
  let b = 0
  let u = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    b += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
    u += ch.length
    map.set(b, u)
  }
  return (byte) => map.get(byte) ?? u
}

export interface Piece {
  text: string
  /** Match index, or null for plain text. */
  match: number | null
  /** Odd matches get the alternate colour, so adjacent matches stay apart. */
  alt: boolean
  selected: boolean
  /** Group number underlined inside the selected match. */
  group: number | null
  /** A zero-length match. */
  caret?: boolean
}

export interface HighlightLine {
  /** 0-based line number. */
  index: number
  pieces: Piece[]
}

/**
 * The test text as lines of plain and highlighted pieces. Only lines in
 * `[from, to)` are built, so a long text costs only what is on screen.
 */
export function highlightLines(
  text: string,
  matches: Match[],
  selected: number,
  from = 0,
  to = Infinity
): HighlightLine[] {
  // Boundaries: every offset where the styling can change.
  const lines: HighlightLine[] = []
  let lineStart = 0
  let lineNo = 0
  let mi = 0
  while (lineStart <= text.length && lineNo < to) {
    const nl = text.indexOf('\n', lineStart)
    const lineEnd = nl < 0 ? text.length : nl
    if (lineNo >= from) {
      while (mi < matches.length && matches[mi].end < lineStart) mi++
      const pieces: Piece[] = []
      let pos = lineStart
      const plain = (end: number) => {
        if (end > pos)
          pieces.push({
            text: text.slice(pos, end),
            match: null,
            alt: false,
            selected: false,
            group: null,
          })
        pos = Math.max(pos, end)
      }
      for (let k = mi; k < matches.length && matches[k].start <= lineEnd; k++) {
        const m = matches[k]
        if (m.end < lineStart) continue
        const isSel = k === selected
        if (m.start === m.end) {
          if (m.start < lineStart) continue
          plain(m.start)
          pieces.push({
            text: '',
            match: k,
            alt: k % 2 === 1,
            selected: isSel,
            group: null,
            caret: true,
          })
          continue
        }
        const s = Math.max(m.start, lineStart)
        const e = Math.min(m.end, lineEnd)
        if (e <= s) continue
        plain(s)
        // Split by the selected match's groups (outermost wins at each offset).
        const cuts = new Set([s, e])
        const groups = isSel
          ? m.groups.filter((g) => g.start !== null && g.end !== null && g.end > g.start)
          : []
        for (const g of groups) {
          if (g.start! > s && g.start! < e) cuts.add(g.start!)
          if (g.end! > s && g.end! < e) cuts.add(g.end!)
        }
        const sorted = [...cuts].sort((a, b) => a - b)
        for (let i = 0; i < sorted.length - 1; i++) {
          const a = sorted[i]
          const b = sorted[i + 1]
          const g = groups.find((x) => x.start! <= a && x.end! >= b)
          pieces.push({
            text: text.slice(a, b),
            match: k,
            alt: k % 2 === 1,
            selected: isSel,
            group: g ? g.index : null,
          })
        }
        pos = e
      }
      plain(lineEnd)
      lines.push({ index: lineNo, pieces })
    }
    if (nl < 0) break
    lineStart = nl + 1
    lineNo++
  }
  return lines
}

/** The lines to render: all of a short text, else a window around `line`. */
export function visibleWindow(
  lineCount: number,
  line: number,
  size: number
): { from: number; to: number } {
  if (lineCount <= size) return { from: 0, to: lineCount }
  const from = Math.max(0, Math.min(line - Math.floor(size / 2), lineCount - size))
  return { from, to: from + size }
}

export function countLines(text: string): number {
  let n = 1
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++
  return n
}
