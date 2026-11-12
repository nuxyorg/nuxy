// Helpers for the token-fallback guard (token-fallbacks.test.ts) and the
// one-off cleanup that removed dead `var(--token, fallback)` fallbacks.

/** Custom properties declared directly in the first `:root { … }` block. */
export function baseRootTokens(css: string): Set<string> {
  const start = css.indexOf(':root')
  if (start < 0) return new Set()
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  const body = css.slice(open + 1, close)
  const tokens = new Set<string>()
  for (const m of body.matchAll(/(^|[;{\s])(--[\w-]+)\s*:/g)) tokens.add(m[2])
  return tokens
}

export interface VarCall {
  name: string
  /** Text after the first top-level comma, trimmed; null without a fallback. */
  fallback: string | null
  /** Offset of `var(` … */
  start: number
  /** … and just past its closing `)`. */
  end: number
}

/** Every `var(--name[, fallback])` in `text`, including nested ones, in source order. */
export function findVarCalls(text: string): VarCall[] {
  const calls: VarCall[] = []
  const re = /var\(\s*(--[\w-]+)\s*/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let depth = 1
    let comma = -1
    let i = m.index + m[0].length
    for (; i < text.length && depth > 0; i++) {
      const ch = text[i]
      if (ch === '(') depth++
      else if (ch === ')') depth--
      else if (ch === ',' && depth === 1 && comma < 0) comma = i
    }
    const end = i // just past the closing ")"
    const fallback = comma < 0 ? null : text.slice(comma + 1, end - 1).trim()
    calls.push({ name: m[1], fallback, start: m.index, end })
    re.lastIndex = m.index + 4 // continue inside, to find nested var() calls
  }
  return calls
}
