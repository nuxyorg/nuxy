// cspell:words abcxyz ABCXYZ
import type { Flavour } from '../types.ts'
import { walk, type Node } from './tokenize.ts'

export interface RedosResult {
  risky: boolean
  /** Which rule fired. */
  reason: 'nested' | 'alternation' | null
  /** The pattern with the risky part rewritten; null when no safe rewrite is known. */
  fix: string | null
  /** Advice key when there is no automatic fix. */
  advice: 'exclusive' | null
}

const SAFE: RedosResult = { risky: false, reason: null, fix: null, advice: null }

/** Characters used to test whether two atoms can match the same character. */
const SAMPLES = [
  ...'abcxyzABCXYZ0123456789_',
  ' ',
  '\t',
  '\n',
  '\r',
  ...'.-+*/\\@#:;,!?"\'()[]{}<>=&|$%^~`',
  'é',
  'ß',
  'ж',
  '中',
  '😀',
  ' ',
]

type CharSet = (c: string) => boolean

/** A predicate for a single-character atom, or null when it is not one. */
function charSet(n: Node): CharSet | null {
  if (n.type === 'char') return (c) => c === n.value || c.toLowerCase() === n.value.toLowerCase()
  if (n.type === 'escape' || n.type === 'dot' || n.type === 'class' || n.type === 'property') {
    let re: RegExp
    try {
      re = new RegExp(`^${n.raw}$`, 'su')
    } catch {
      try {
        re = new RegExp(`^${n.raw}$`, 's')
      } catch {
        return () => true
      }
    }
    return (c) => re.test(c)
  }
  return null
}

function overlaps(a: CharSet, b: CharSet, extra: string[] = []): boolean {
  return [...SAMPLES, ...extra].some((c) => a(c) && b(c))
}

/** Single-character atoms a node consists of (null when it has anything else). */
function atoms(n: Node): Array<{ set: CharSet; sample: string[] }> | null {
  const out: Array<{ set: CharSet; sample: string[] }> = []
  let ok = true
  const visit = (x: Node) => {
    if (!ok) return
    if (x.type === 'sequence') x.items.forEach(visit)
    else if (x.type === 'quantifier') visit(x.body)
    else if (
      x.type === 'group' &&
      (x.kind === 'capture' || x.kind === 'named' || x.kind === 'noncapture')
    )
      visit(x.body)
    else if (x.type === 'anchor') return
    else {
      const set = charSet(x)
      if (!set) ok = false
      else out.push({ set, sample: x.type === 'char' ? [x.value] : [] })
    }
  }
  visit(n)
  return ok ? out : null
}

function unbounded(n: Node): n is Extract<Node, { type: 'quantifier' }> {
  return n.type === 'quantifier' && n.max === Infinity && !n.possessive
}

function bodyItems(n: Node): Node[] {
  let b = n
  while (
    b.type === 'group' &&
    (b.kind === 'capture' || b.kind === 'named' || b.kind === 'noncapture')
  )
    b = b.body
  return b.type === 'sequence' ? b.items : [b]
}

/** Can the two branches match a common string (each atom overlaps one of the other)? */
function branchesOverlap(a: Node, b: Node): boolean {
  const x = atoms(a)
  const y = atoms(b)
  if (!x || !y || !x.length || !y.length) return false
  const covers = (p: typeof x, q: typeof x) =>
    p.every((u) => q.some((v) => overlaps(u.set, v.set, [...u.sample, ...v.sample])))
  return covers(x, y) && covers(y, x)
}

interface Finding {
  reason: 'nested' | 'alternation'
  outer: Extract<Node, { type: 'quantifier' }>
  inner?: Extract<Node, { type: 'quantifier' }>
  items?: Node[]
}

function inspect(outer: Extract<Node, { type: 'quantifier' }>): Finding | null {
  const items = bodyItems(outer.body)
  // (a|aa)*: alternatives that can match the same text.
  if (items.length === 1 && items[0].type === 'alternation') {
    const br = items[0].branches
    for (let i = 0; i < br.length; i++)
      for (let j = i + 1; j < br.length; j++)
        if (branchesOverlap(br[i], br[j])) return { reason: 'alternation', outer }
  }
  // (a+)+, (\w+\s?)*: an inner unbounded repetition whose neighbours are optional
  // or can match the same characters, so the outer loop can split a run many ways.
  for (const inner of items) {
    if (!unbounded(inner)) continue
    const set = atoms(inner.body)
    if (!set) continue
    const others = items.filter((x) => x !== inner)
    const ok = others.every((o) => {
      if (o.type === 'anchor') return false
      if (o.type === 'quantifier' && o.min === 0) return true
      const os = atoms(o)
      if (!os) return false
      return os.every((u) => set.some((v) => overlaps(u.set, v.set, [...u.sample, ...v.sample])))
    })
    if (ok) return { reason: 'nested', outer, inner, items }
  }
  return null
}

function suggestFix(f: Finding, source: string, flavour: Flavour): string | null {
  const before = source.slice(0, f.outer.start)
  const after = source.slice(f.outer.end)
  const outerStar = f.outer.min === 0
  if (f.reason === 'alternation') {
    if (flavour === 'pcre' || flavour === 'py') {
      const q = f.outer.raw.slice(f.outer.body.raw.length)
      return `${before}(?>${bodyItems(f.outer.body)[0].raw})${q}${after}`
    }
    return null
  }
  const inner = f.inner!
  const items = f.items!
  const atom = inner.body.raw
  if (items.length === 1) {
    // (X+)+ → X+, (X*)* → X*
    const star = outerStar || inner.min === 0
    return `${before}${atom}${star ? '*' : '+'}${after}`
  }
  // (X+Y?)* → (?:X+Y)*X*   (X+Y?)+ → (?:X+Y)*X+
  if (
    items.length === 2 &&
    items[0] === inner &&
    items[1].type === 'quantifier' &&
    items[1].min === 0 &&
    items[1].max === 1
  ) {
    const y = items[1].body.raw
    const sep = atoms(items[1].body)
    const x = atoms(inner.body)
    if (sep && x && !sep.some((u) => x.some((v) => overlaps(u.set, v.set)))) {
      return `${before}(?:${atom}+${y})*${atom}${outerStar ? '*' : '+'}${after}`
    }
  }
  if (flavour === 'pcre')
    return `${before}(?>${f.outer.body.raw})${f.outer.raw.slice(f.outer.body.raw.length)}${after}`
  return null
}

/**
 * Static check for exponential backtracking: an unbounded repetition of a
 * group that contains another unbounded repetition over the same characters,
 * or of alternatives that can match the same text. A heuristic: it catches the
 * classic shapes, not every slow pattern (polynomial cases such as `\d+\d+$`
 * are not flagged).
 */
export function checkRedos(root: Node, source: string, flavour: Flavour): RedosResult {
  let finding: Finding | null = null
  walk(root, (n) => {
    if (finding || !unbounded(n)) return
    if (n.body.type !== 'group' || n.body.kind === 'atomic') return
    finding = inspect(n)
  })
  if (!finding) return SAFE
  const f = finding as Finding
  const fix = suggestFix(f, source, flavour)
  return {
    risky: true,
    reason: f.reason,
    fix,
    advice: fix ? null : 'exclusive',
  }
}
