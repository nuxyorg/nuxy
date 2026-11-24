import type { Psi, PsiLine } from '../types.ts'

const LINE = {
  some: /^some avg10=([\d.]+) avg60=([\d.]+) avg300=([\d.]+) total=(\d+)/m,
  full: /^full avg10=([\d.]+) avg60=([\d.]+) avg300=([\d.]+) total=(\d+)/m,
}

function lineOf(text: string, kind: 'some' | 'full'): PsiLine | null {
  const m = LINE[kind].exec(text)
  if (!m) return null
  return { avg10: Number(m[1]), avg60: Number(m[2]), avg300: Number(m[3]), total: Number(m[4]) }
}

/** `/proc/pressure/{cpu,memory,io}` → `some` and `full`; null without PSI. */
export function parsePsi(text: string | null): Psi | null {
  if (!text) return null
  const some = lineOf(text, 'some')
  if (!some) return null
  return { some, full: lineOf(text, 'full') }
}
