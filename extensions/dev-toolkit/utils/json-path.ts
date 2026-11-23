/**
 * A small, safe subset of jq: path expressions only.
 *
 *   .  .key  ."key"  .["key"]  [n]  [-n]  []  keys  length  joined with "|"
 *
 * No functions, no arithmetic, no recursion, no code execution.
 */

export type PathOp =
  | { type: 'key'; name: string }
  | { type: 'index'; n: number }
  | { type: 'iterate' }
  | { type: 'keys' }
  | { type: 'length' }

export type PathErrorCode =
  | 'syntax'
  | 'unsupported'
  | 'notObject'
  | 'notIndexable'
  | 'notIterable'
  | 'noKeys'
  | 'noLength'

export class PathError extends Error {
  constructor(
    readonly code: PathErrorCode,
    readonly vars: Record<string, string | number> = {}
  ) {
    super(`${code} ${JSON.stringify(vars)}`)
    this.name = 'PathError'
  }
}

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y
const INDEX = /-?\d+/y

function readString(src: string, start: number): { value: string; end: number } {
  // A JSON string literal starting at `start` (a double quote).
  let i = start + 1
  while (i < src.length) {
    if (src[i] === '\\') i += 2
    else if (src[i] === '"') break
    else i++
  }
  if (i >= src.length) throw new PathError('syntax', { at: start + 1 })
  try {
    return { value: JSON.parse(src.slice(start, i + 1)) as string, end: i + 1 }
  } catch {
    throw new PathError('syntax', { at: start + 1 })
  }
}

/** One pipe segment: a path (`.a[0]`) or a bare word (`keys`, `length`). */
function parseSegment(src: string, offset: number): PathOp[] {
  const s = src.trim()
  const lead = src.length - src.trimStart().length
  const at = (i: number) => ({ at: offset + lead + i + 1 })
  if (!s) throw new PathError('syntax', at(0))

  IDENT.lastIndex = 0
  const word = IDENT.exec(s)
  if (word && word.index === 0) {
    if (word[0].length !== s.length) {
      // `map(…)`, `select(…)`, `env.x`: anything after a word is a function call or worse.
      throw new PathError('unsupported', { token: s })
    }
    if (s === 'keys') return [{ type: 'keys' }]
    if (s === 'length') return [{ type: 'length' }]
    throw new PathError('unsupported', { token: s })
  }
  if (s[0] !== '.') throw new PathError('syntax', at(0))

  const ops: PathOp[] = []
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (ch === '.') {
      const next = s[i + 1]
      if (next === undefined) {
        if (i === 0) return ops // "." alone
        throw new PathError('syntax', at(i))
      }
      if (next === '"') {
        const { value, end } = readString(s, i + 1)
        ops.push({ type: 'key', name: value })
        i = end
        continue
      }
      if (next === '[') {
        i++
        continue
      }
      IDENT.lastIndex = i + 1
      const m = IDENT.exec(s)
      if (!m || m.index !== i + 1) throw new PathError('syntax', at(i + 1))
      ops.push({ type: 'key', name: m[0] })
      i += 1 + m[0].length
      continue
    }
    if (ch === '[') {
      const inner = s[i + 1]
      if (inner === ']') {
        ops.push({ type: 'iterate' })
        i += 2
        continue
      }
      if (inner === '"') {
        const { value, end } = readString(s, i + 1)
        if (s[end] !== ']') throw new PathError('syntax', at(end))
        ops.push({ type: 'key', name: value })
        i = end + 1
        continue
      }
      INDEX.lastIndex = i + 1
      const m = INDEX.exec(s)
      if (!m || m.index !== i + 1 || s[i + 1 + m[0].length] !== ']') {
        throw new PathError('syntax', at(i + 1))
      }
      ops.push({ type: 'index', n: Number(m[0]) })
      i += m[0].length + 2
      continue
    }
    throw new PathError('syntax', at(i))
  }
  return ops
}

/** Parses a path; throws `PathError` for anything outside the subset. */
export function parsePath(src: string): PathOp[] {
  const ops: PathOp[] = []
  let offset = 0
  // A quoted key containing "|" is not supported: the split happens first.
  for (const segment of src.split('|')) {
    ops.push(...parseSegment(segment, offset))
    offset += segment.length + 1
  }
  return ops
}

function typeName(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function step(value: unknown, op: PathOp): unknown[] {
  switch (op.type) {
    case 'key':
      if (value === null) return [null]
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new PathError('notObject', { type: typeName(value) })
      }
      return [
        Object.prototype.hasOwnProperty.call(value, op.name)
          ? (value as Record<string, unknown>)[op.name]
          : null,
      ]
    case 'index': {
      if (value === null) return [null]
      if (!Array.isArray(value)) throw new PathError('notIndexable', { type: typeName(value) })
      const i = op.n < 0 ? value.length + op.n : op.n
      return [i >= 0 && i < value.length ? value[i] : null]
    }
    case 'iterate':
      if (Array.isArray(value)) return value
      if (value && typeof value === 'object') return Object.values(value)
      throw new PathError('notIterable', { type: typeName(value) })
    case 'keys':
      if (Array.isArray(value)) return [value.map((_, i) => i)]
      if (value && typeof value === 'object') return [Object.keys(value).sort()]
      throw new PathError('noKeys', { type: typeName(value) })
    case 'length':
      if (value === null) return [0]
      if (typeof value === 'string') return [[...value].length]
      if (typeof value === 'number') return [Math.abs(value)]
      if (Array.isArray(value)) return [value.length]
      if (typeof value === 'object') return [Object.keys(value as object).length]
      throw new PathError('noLength', { type: typeName(value) })
  }
}

/** Every value `path` yields from `doc`, like `jq -c`. */
export function queryJson(doc: unknown, path: string): unknown[] {
  let values = [doc]
  for (const op of parsePath(path)) values = values.flatMap((v) => step(v, op))
  return values
}

/** Splits `JSON | path` at the first `|` outside a JSON string; null when there is none. */
export function splitJsonQuery(input: string): { json: string; path: string } | null {
  let inString = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
    } else if (ch === '"') {
      inString = true
    } else if (ch === '|') {
      return { json: input.slice(0, i).trim(), path: input.slice(i + 1).trim() }
    }
  }
  return null
}
