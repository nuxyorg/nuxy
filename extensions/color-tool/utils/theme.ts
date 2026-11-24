import type { Color, NamedMatch, ThemeToken } from '../types.ts'
import { deltaEOK } from './convert.ts'
import { parseColor } from './parse.ts'

/** The ui-default color tokens a theme extension overrides. */
export const THEME_TOKENS = [
  '--color-text',
  '--color-text-muted',
  '--color-accent',
  '--color-surface',
  '--color-border',
  '--color-success',
  '--color-warning',
  '--color-danger',
  '--color-danger-bg',
  '--color-danger-border',
  '--color-info',
  '--color-preview-bg',
]

/** The active theme's tokens with a parseable value (`read` is `getPropertyValue`). */
export function themeTokens(read: (name: string) => string): ThemeToken[] {
  const out: ThemeToken[] = []
  for (const name of THEME_TOKENS) {
    const value = (read(name) ?? '').trim()
    const color = value ? parseColor(value) : null
    if (color) out.push({ name, value, color })
  }
  return out
}

export function closestToken(c: Color, tokens: ThemeToken[]): NamedMatch | null {
  let best: NamedMatch | null = null
  for (const t of tokens) {
    const d = Math.round(deltaEOK({ ...c, alpha: 1 }, { ...t.color, alpha: 1 }) * 1000) / 10
    if (!best || d < best.deltaE) best = { name: t.name, color: t.color, deltaE: d }
  }
  return best
}
