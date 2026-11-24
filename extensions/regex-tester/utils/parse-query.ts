// cspell:words dgimsuvy gims gimsux gimsx
import type { Flavour, ParsedQuery, QueryError } from '../types.ts'

/** Flags each flavour understands (`g` everywhere: all matches vs the first). */
export const FLAVOUR_FLAGS: Record<Flavour, string> = {
  js: 'dgimsuvy',
  pcre: 'gimsux',
  py: 'gimsx',
  go: 'gimsU',
}

const PREFIX = /^(js|pcre|py|go):\s*/

export interface QueryDefaults {
  flags: string
  flavour: Flavour
}

function validateFlags(flags: string, flavour: Flavour): QueryError | null {
  const allowed = FLAVOUR_FLAGS[flavour]
  const seen = new Set<string>()
  for (const f of flags) {
    if (!allowed.includes(f)) return { key: 'flagUnknown', vars: { flag: f } }
    if (seen.has(f)) return { key: 'flagDuplicate', vars: { flag: f } }
    seen.add(f)
  }
  if (seen.has('u') && seen.has('v')) return { key: 'flagsUV' }
  return null
}

/** Index of the slash closing a `/…/` literal that starts at 0, or -1. */
function closingSlash(q: string): number {
  let inClass = false
  for (let i = 1; i < q.length; i++) {
    const c = q[i]
    if (c === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
    } else if (c === '[') inClass = true
    else if (c === '/') return i
  }
  return -1
}

/** Index of a ` → ` / ` -> ` arrow outside groups and classes in a bare pattern, or -1. */
function bareArrow(q: string): { at: number; len: number } {
  let inClass = false
  for (let i = 0; i < q.length; i++) {
    const c = q[i]
    if (c === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
      continue
    }
    if (c === '[') {
      inClass = true
      continue
    }
    const m = /^\s+(→|->)(\s+|$)/.exec(q.slice(i))
    if (m && /\s/.test(c)) return { at: i, len: m[0].length }
  }
  return { at: -1, len: 0 }
}

/** Splits the omnibar query into flavour, pattern, flags and replacement. */
export function parseQuery(query: string, defaults: QueryDefaults): ParsedQuery {
  let rest = query
  let flavour = defaults.flavour
  const prefix = PREFIX.exec(rest)
  if (prefix) {
    flavour = prefix[1] as Flavour
    rest = rest.slice(prefix[0].length)
  }
  const defaultFlags = [...defaults.flags]
    .filter((f) => FLAVOUR_FLAGS[flavour].includes(f))
    .join('')

  if (rest.startsWith('/') && rest.length > 1) {
    const end = closingSlash(rest)
    if (end < 0) {
      return {
        flavour,
        source: rest.slice(1),
        flags: '',
        replacement: null,
        error: { key: 'unterminated' },
      }
    }
    const source = rest.slice(1, end)
    const after = rest.slice(end + 1)
    const m = /^([A-Za-z]*)\s*(?:(→|->)\s?(.*))?$/s.exec(after)
    const flags = m ? m[1] : after.split(/\s/)[0]
    const replacement = m && m[2] ? (m[3] ?? '') : null
    return { flavour, source, flags, replacement, error: validateFlags(flags, flavour) }
  }

  const arrow = bareArrow(rest)
  if (arrow.at >= 0) {
    return {
      flavour,
      source: rest.slice(0, arrow.at),
      flags: defaultFlags,
      replacement: rest.slice(arrow.at + arrow.len),
      error: null,
    }
  }
  return { flavour, source: rest, flags: defaultFlags, replacement: null, error: null }
}

/** Escapes unescaped slashes so the source fits in a `/…/` literal. */
export function escapeSlashes(source: string): string {
  let out = ''
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      out += c + (source[i + 1] ?? '')
      i++
    } else out += c === '/' ? '\\/' : c
  }
  return out
}

/** The query for a parsed pattern (inverse of `parseQuery` for literals). */
export function formatQuery(
  p: Pick<ParsedQuery, 'flavour' | 'source' | 'flags' | 'replacement'>
): string {
  const prefix = p.flavour === 'js' ? '' : `${p.flavour}: `
  const rep = p.replacement === null ? '' : ` → ${p.replacement}`
  return `${prefix}/${escapeSlashes(p.source)}/${p.flags}${rep}`
}

/** The query with another flavour prefix (none for the default flavour). */
export function withFlavour(
  query: string,
  flavour: Flavour,
  defaultFlavour: Flavour = 'js'
): string {
  const rest = query.replace(PREFIX, '')
  return flavour === defaultFlavour ? rest : `${flavour}: ${rest}`
}
