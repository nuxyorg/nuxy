import type { Flavour } from '../types.ts'

/** Character-class shorthands (`\d`, `\W`, …). */
export type EscapeKind = 'digit' | 'notDigit' | 'word' | 'notWord' | 'space' | 'notSpace'

export type AnchorKind =
  | 'start'
  | 'end'
  | 'wordBoundary'
  | 'notWordBoundary'
  | 'textStart'
  | 'textEnd'
  | 'textEndNewline'
  | 'matchStart'

export type ControlName =
  | 'newline'
  | 'tab'
  | 'carriageReturn'
  | 'formFeed'
  | 'verticalTab'
  | 'null'
  | 'backspace'

export type GroupKind =
  | 'capture'
  | 'named'
  | 'noncapture'
  | 'lookahead'
  | 'negLookahead'
  | 'lookbehind'
  | 'negLookbehind'
  | 'atomic'
  | 'flags'

interface Base {
  /** Offsets into the pattern source. */
  start: number
  end: number
  raw: string
}

export type ClassItem =
  | (Base & { type: 'char'; value: string })
  | (Base & { type: 'range'; from: string; to: string })
  | (Base & { type: 'escape'; kind: EscapeKind })
  | (Base & { type: 'property'; name: string; negated: boolean })
  | (Base & { type: 'control'; name: ControlName })
  | (Base & { type: 'posix'; name: string; negated: boolean })

export interface SequenceNode extends Base {
  type: 'sequence'
  items: Node[]
}

export type Node =
  | SequenceNode
  | (Base & { type: 'alternation'; branches: SequenceNode[] })
  | (Base & {
      type: 'group'
      kind: GroupKind
      body: Node
      /** Capture number (capture / named). */
      index?: number
      name?: string
      /** Scoped flags of `(?i:…)`. */
      flags?: string
    })
  | (Base & {
      type: 'quantifier'
      body: Node
      min: number
      max: number
      lazy: boolean
      possessive: boolean
    })
  | (Base & { type: 'char'; value: string; escaped: boolean })
  | (Base & { type: 'escape'; kind: EscapeKind })
  | (Base & { type: 'dot' })
  | (Base & { type: 'anchor'; kind: AnchorKind })
  | (Base & { type: 'class'; negated: boolean; items: ClassItem[] })
  | (Base & { type: 'backref'; ref: number | string; python?: boolean })
  | (Base & { type: 'property'; name: string; negated: boolean })
  | (Base & { type: 'control'; name: ControlName })
  | (Base & { type: 'inlineFlags'; on: string; off: string })
  | (Base & { type: 'recursion'; ref: string })
  | (Base & { type: 'comment'; text: string })

/** A node without its source position (filled in by the parser). */
type Bare<T> = T extends unknown ? Omit<T, 'start' | 'end' | 'raw'> : never

export type ParseErrorKey = 'unclosedGroup' | 'unmatchedParen' | 'unclosedClass' | 'nothingToRepeat'

export interface ParseResult {
  root: Node
  error: { key: ParseErrorKey; offset: number } | null
  groups: Array<{ index: number; name: string | null }>
}

const ESCAPES: Record<string, EscapeKind> = {
  d: 'digit',
  D: 'notDigit',
  w: 'word',
  W: 'notWord',
  s: 'space',
  S: 'notSpace',
}

const CONTROLS: Record<string, ControlName> = {
  n: 'newline',
  t: 'tab',
  r: 'carriageReturn',
  f: 'formFeed',
  v: 'verticalTab',
  0: 'null',
}

class ParseError extends Error {
  constructor(
    readonly key: ParseErrorKey,
    readonly offset: number
  ) {
    super(key)
  }
}

/**
 * Parses a pattern into a token tree, in one left-to-right pass (linear in the
 * pattern length). Dialect differences follow `flavour`: in JavaScript `[]` is
 * an empty class, elsewhere a leading `]` is a literal.
 */
export function parsePattern(source: string, flavour: Flavour): ParseResult {
  let pos = 0
  let groupCount = 0
  const groups: ParseResult['groups'] = []
  const src = source

  const node = (start: number, n: Bare<Node>): Node =>
    ({ ...n, start, end: pos, raw: src.slice(start, pos) }) as Node

  function parseAlternation(): Node {
    const start = pos
    const branches: SequenceNode[] = [parseSequence()]
    while (src[pos] === '|') {
      pos++
      branches.push(parseSequence())
    }
    if (branches.length === 1) return branches[0]
    return node(start, { type: 'alternation', branches })
  }

  function parseSequence(): SequenceNode {
    const start = pos
    const items: Node[] = []
    while (pos < src.length && src[pos] !== '|' && src[pos] !== ')') {
      const atomStart = pos
      if ('*+?'.includes(src[pos]) || (src[pos] === '{' && quantifierAt(pos))) {
        throw new ParseError('nothingToRepeat', pos)
      }
      let atom = parseAtom()
      for (;;) {
        const q = quantifierAt(pos)
        if (!q) break
        if (atom.type === 'anchor' || atom.type === 'inlineFlags' || atom.type === 'comment') {
          throw new ParseError('nothingToRepeat', pos)
        }
        pos = q.end
        let lazy = false
        let possessive = false
        if (src[pos] === '?') {
          lazy = true
          pos++
        } else if (src[pos] === '+') {
          possessive = true
          pos++
        }
        atom = node(atomStart, {
          type: 'quantifier',
          body: atom,
          min: q.min,
          max: q.max,
          lazy,
          possessive,
        })
      }
      items.push(atom)
    }
    return node(start, { type: 'sequence', items }) as SequenceNode
  }

  function quantifierAt(i: number): { min: number; max: number; end: number } | null {
    const c = src[i]
    if (c === '*') return { min: 0, max: Infinity, end: i + 1 }
    if (c === '+') return { min: 1, max: Infinity, end: i + 1 }
    if (c === '?') return { min: 0, max: 1, end: i + 1 }
    if (c !== '{') return null
    const m = /^\{(\d*)(,(\d*))?\}/.exec(src.slice(i, i + 32))
    if (!m) return null
    if (m[1] === '' && (flavour !== 'py' || m[2] === undefined)) return null
    const min = m[1] === '' ? 0 : Number(m[1])
    const max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3])
    return { min, max, end: i + m[0].length }
  }

  function parseAtom(): Node {
    const start = pos
    const c = src[pos]
    if (c === '(') return parseGroup()
    if (c === '[') return parseClass()
    if (c === '.') {
      pos++
      return node(start, { type: 'dot' })
    }
    if (c === '^' || c === '$') {
      pos++
      return node(start, { type: 'anchor', kind: c === '^' ? 'start' : 'end' })
    }
    if (c === '\\') return parseEscape()
    // A code point, not half a surrogate pair.
    const cp = String.fromCodePoint(src.codePointAt(pos)!)
    pos += cp.length
    return node(start, { type: 'char', value: cp, escaped: false })
  }

  function parseEscape(): Node {
    const start = pos
    pos++ // backslash
    const c = src[pos]
    if (c === undefined) return node(start, { type: 'char', value: '\\', escaped: true })
    pos++
    if (ESCAPES[c]) return node(start, { type: 'escape', kind: ESCAPES[c] })
    if (c === 'b') return node(start, { type: 'anchor', kind: 'wordBoundary' })
    if (c === 'B') return node(start, { type: 'anchor', kind: 'notWordBoundary' })
    if (flavour !== 'js') {
      if (c === 'A') return node(start, { type: 'anchor', kind: 'textStart' })
      if (c === 'z') return node(start, { type: 'anchor', kind: 'textEnd' })
      if (c === 'Z')
        return node(start, {
          type: 'anchor',
          kind: flavour === 'py' ? 'textEnd' : 'textEndNewline',
        })
      if (c === 'G') return node(start, { type: 'anchor', kind: 'matchStart' })
    }
    if (c >= '1' && c <= '9') {
      while (/\d/.test(src[pos] ?? '')) pos++
      return node(start, { type: 'backref', ref: Number(src.slice(start + 1, pos)) })
    }
    if (c === 'k' && (src[pos] === '<' || src[pos] === '{' || src[pos] === "'")) {
      const close = { '<': '>', '{': '}', "'": "'" }[src[pos]]!
      const end = src.indexOf(close, pos + 1)
      if (end > 0) {
        const name = src.slice(pos + 1, end)
        pos = end + 1
        return node(start, { type: 'backref', ref: name })
      }
    }
    if ((c === 'p' || c === 'P') && src[pos] === '{') {
      const end = src.indexOf('}', pos)
      if (end > 0) {
        const name = src.slice(pos + 1, end)
        pos = end + 1
        return node(start, { type: 'property', name, negated: c === 'P' })
      }
    }
    const ctrl = parseControlOrChar(c, start)
    return ctrl
  }

  /** The escape after `\c` was consumed at `pos - 1`: controls and code escapes. */
  function parseControlOrChar(c: string, start: number): Node {
    if (CONTROLS[c] && !(c === '0' && /\d/.test(src[pos] ?? ''))) {
      return node(start, { type: 'control', name: CONTROLS[c] })
    }
    if (c === 'x') {
      const brace = /^\{([0-9a-fA-F]+)\}/.exec(src.slice(pos))
      const two = /^[0-9a-fA-F]{2}/.exec(src.slice(pos))
      const hex = brace ? brace[1] : two ? two[0] : null
      if (hex) {
        pos += brace ? brace[0].length : 2
        return charFromCode(start, parseInt(hex, 16))
      }
    }
    if (c === 'u') {
      const brace = /^\{([0-9a-fA-F]+)\}/.exec(src.slice(pos))
      const four = /^[0-9a-fA-F]{4}/.exec(src.slice(pos))
      if (brace || four) {
        pos += brace ? brace[0].length : 4
        return charFromCode(start, parseInt(brace ? brace[1] : four![0], 16))
      }
    }
    if (c === 'c' && /[A-Za-z]/.test(src[pos] ?? '')) {
      pos++
      return charFromCode(start, src.charCodeAt(pos - 1) % 32)
    }
    // An escaped code point: `\.`, `\/`, `\😀`.
    pos-- // back to the escaped character
    const cp = String.fromCodePoint(src.codePointAt(pos)!)
    pos += cp.length
    return node(start, { type: 'char', value: cp, escaped: true })
  }

  function charFromCode(start: number, code: number): Node {
    const value = code <= 0x10ffff ? String.fromCodePoint(code) : '�'
    return node(start, { type: 'char', value, escaped: true })
  }

  function parseGroup(): Node {
    const start = pos
    pos++ // (
    let kind: GroupKind = 'capture'
    let name: string | undefined
    let flags: string | undefined
    if (src[pos] === '?') {
      const rest = src.slice(pos + 1, pos + 64)
      let m: RegExpExecArray | null
      if (rest.startsWith(':')) {
        kind = 'noncapture'
        pos += 2
      } else if (rest.startsWith('=')) {
        kind = 'lookahead'
        pos += 2
      } else if (rest.startsWith('!')) {
        kind = 'negLookahead'
        pos += 2
      } else if (rest.startsWith('<=')) {
        kind = 'lookbehind'
        pos += 3
      } else if (rest.startsWith('<!')) {
        kind = 'negLookbehind'
        pos += 3
      } else if (rest.startsWith('>')) {
        kind = 'atomic'
        pos += 2
      } else if ((m = /^(?:P?<([A-Za-z_]\w*)>|'([A-Za-z_]\w*)')/.exec(rest))) {
        kind = 'named'
        name = m[1] ?? m[2]
        pos += 1 + m[0].length
      } else if ((m = /^P=([A-Za-z_]\w*)\)/.exec(rest))) {
        pos += 1 + m[0].length
        return node(start, { type: 'backref', ref: m[1], python: true })
      } else if ((m = /^(R|[+-]?\d+|&\w+|P>\w+)\)/.exec(rest))) {
        pos += 1 + m[0].length
        return node(start, { type: 'recursion', ref: m[1] })
      } else if ((m = /^#([^)]*)\)/.exec(rest))) {
        pos += 1 + m[0].length
        return node(start, { type: 'comment', text: m[1] })
      } else if ((m = /^([a-zA-Z]*)(?:-([a-zA-Z]*))?\)/.exec(rest))) {
        pos += 1 + m[0].length
        return node(start, { type: 'inlineFlags', on: m[1], off: m[2] ?? '' })
      } else if ((m = /^([a-zA-Z]*(?:-[a-zA-Z]*)?):/.exec(rest))) {
        kind = 'flags'
        flags = m[1]
        pos += 1 + m[0].length
      }
    }
    let index: number | undefined
    if (kind === 'capture' || kind === 'named') {
      index = ++groupCount
      groups.push({ index, name: name ?? null })
    }
    const body = parseAlternation()
    if (src[pos] !== ')') throw new ParseError('unclosedGroup', start)
    pos++
    return node(start, { type: 'group', kind, body, index, name, flags })
  }

  function parseClass(): Node {
    const start = pos
    pos++ // [
    let negated = false
    if (src[pos] === '^') {
      negated = true
      pos++
    }
    const items: ClassItem[] = []
    let first = true
    for (;;) {
      if (pos >= src.length) throw new ParseError('unclosedClass', start)
      const c = src[pos]
      if (c === ']' && !(first && flavour !== 'js')) {
        pos++
        break
      }
      first = false
      const itemStart = pos
      if (c === '[' && flavour !== 'js') {
        const posix = /^\[:(\^?)([a-z]+):\]/.exec(src.slice(pos))
        if (posix) {
          pos += posix[0].length
          items.push(
            classItem(itemStart, { type: 'posix', name: posix[2], negated: posix[1] === '^' })
          )
          continue
        }
      }
      const single = classAtom()
      if (
        single.type === 'char' &&
        src[pos] === '-' &&
        src[pos + 1] !== undefined &&
        src[pos + 1] !== ']'
      ) {
        const save = pos
        pos++
        const to = classAtom()
        if (to.type === 'char') {
          items.push(classItem(itemStart, { type: 'range', from: single.value, to: to.value }))
          continue
        }
        // `[a-\d]`: the dash is a literal.
        pos = save
      }
      items.push(single)
    }
    return node(start, { type: 'class', negated, items })
  }

  function classItem(start: number, n: Bare<ClassItem>): ClassItem {
    return { ...n, start, end: pos, raw: src.slice(start, pos) } as ClassItem
  }

  function classAtom(): ClassItem {
    const start = pos
    if (src[pos] !== '\\') {
      const cp = String.fromCodePoint(src.codePointAt(pos)!)
      pos += cp.length
      return classItem(start, { type: 'char', value: cp })
    }
    pos++
    const c = src[pos]
    if (c === undefined) return classItem(start, { type: 'char', value: '\\' })
    pos++
    if (ESCAPES[c]) return classItem(start, { type: 'escape', kind: ESCAPES[c] })
    if (c === 'b') return classItem(start, { type: 'control', name: 'backspace' })
    if ((c === 'p' || c === 'P') && src[pos] === '{') {
      const end = src.indexOf('}', pos)
      if (end > 0) {
        const name = src.slice(pos + 1, end)
        pos = end + 1
        return classItem(start, { type: 'property', name, negated: c === 'P' })
      }
    }
    const n = parseControlOrChar(c, start)
    if (n.type === 'control') return classItem(start, { type: 'control', name: n.name })
    return classItem(start, { type: 'char', value: n.type === 'char' ? n.value : c })
  }

  try {
    const root = parseAlternation()
    if (pos < src.length) throw new ParseError('unmatchedParen', pos)
    return { root, error: null, groups }
  } catch (err) {
    if (!(err instanceof ParseError)) throw err
    // Keep what parsed so far for the explanation: re-parse the prefix.
    const prefix = src.slice(0, err.offset)
    const partial = prefix === src ? null : parsePattern(prefix, flavour)
    return {
      root:
        partial?.error === null
          ? partial.root
          : { type: 'sequence', items: [], start: 0, end: 0, raw: '' },
      error: { key: err.key, offset: err.offset },
      groups: partial?.error === null ? partial.groups : [],
    }
  }
}

/** Every node of the tree, depth first. */
export function walk(n: Node, visit: (n: Node) => void): void {
  visit(n)
  if (n.type === 'sequence') n.items.forEach((x) => walk(x, visit))
  else if (n.type === 'alternation') n.branches.forEach((x) => walk(x, visit))
  else if (n.type === 'group' || n.type === 'quantifier') walk(n.body, visit)
}
