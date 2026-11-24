import type { Translate } from '../types.ts'
import type { ClassItem, Node } from './tokenize.ts'

export interface ExplainLine {
  depth: number
  text: string
}

export interface ExplainContext {
  t: Translate
  /** Pattern flags: `s` changes the dot, `m` the anchors. */
  flags: string
}

/** Shown for a character outside the printable range. */
function showChar(c: string): string {
  const code = c.codePointAt(0)!
  if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) {
    return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
  }
  return c
}

function quantifierText(n: Extract<Node, { type: 'quantifier' }>, t: Translate): string {
  const { min, max } = n
  let text: string
  if (min === 0 && max === Infinity) text = t('explain.q.star')
  else if (min === 1 && max === Infinity) text = t('explain.q.plus')
  else if (min === 0 && max === 1) text = t('explain.q.optional')
  else if (min === max) text = t('explain.q.exactly', { n: min })
  else if (max === Infinity) text = t('explain.q.atLeast', { n: min })
  else text = t('explain.q.between', { min, max })
  if (n.lazy) text += t('explain.q.lazy')
  if (n.possessive) text += t('explain.q.possessive')
  return text
}

function classItemText(item: ClassItem, t: Translate): string {
  switch (item.type) {
    case 'char':
      return t('explain.quoted', { char: showChar(item.value) })
    case 'range':
      return `${showChar(item.from)}–${showChar(item.to)}`
    case 'escape':
      return t(`explain.escape.${item.kind}`)
    case 'property':
      return t(item.negated ? 'explain.notProperty' : 'explain.property', { name: item.name })
    case 'control':
      return t(`explain.control.${item.name}`)
    case 'posix':
      return t(item.negated ? 'explain.notPosix' : 'explain.posix', { name: item.name })
  }
}

/** A one-line description of an atom (no children). */
function atomText(n: Node, ctx: ExplainContext): string {
  const { t, flags } = ctx
  switch (n.type) {
    case 'char':
      return t('explain.char', { char: showChar(n.value) })
    case 'escape':
      return t(`explain.escape.${n.kind}`)
    case 'dot':
      return t(flags.includes('s') ? 'explain.dotAll' : 'explain.dot')
    case 'anchor':
      if (n.kind === 'start')
        return t(flags.includes('m') ? 'explain.anchor.lineStart' : 'explain.anchor.textStart')
      if (n.kind === 'end')
        return t(flags.includes('m') ? 'explain.anchor.lineEnd' : 'explain.anchor.textEnd')
      return t(`explain.anchor.${n.kind}`)
    case 'class': {
      if (n.items.length === 0) return t(n.negated ? 'explain.dotAll' : 'explain.emptyClass')
      const list = n.items.map((i) => classItemText(i, t)).join(', ')
      return t(n.negated ? 'explain.notClass' : 'explain.class', { items: list })
    }
    case 'backref':
      return typeof n.ref === 'number'
        ? t('explain.backref', { ref: n.ref })
        : t('explain.backrefNamed', { name: n.ref })
    case 'property':
      return t(n.negated ? 'explain.notPropertyChar' : 'explain.propertyChar', { name: n.name })
    case 'control':
      return t(`explain.control.${n.name}`)
    case 'inlineFlags':
      return n.off
        ? t('explain.inlineFlagsOff', { on: n.on, off: n.off })
        : t('explain.inlineFlags', { flags: n.on })
    case 'recursion':
      return t(n.ref === 'R' || n.ref === '0' ? 'explain.recursion' : 'explain.subroutine', {
        ref: n.ref,
      })
    case 'comment':
      return t('explain.comment', { text: n.text })
    default:
      return n.raw
  }
}

function groupHeader(n: Extract<Node, { type: 'group' }>, t: Translate): string {
  switch (n.kind) {
    case 'capture':
      return t('explain.group.capture', { index: n.index ?? 0 })
    case 'named':
      return t('explain.group.named', { name: n.name ?? '' })
    case 'flags':
      return t('explain.group.flags', { flags: n.flags ?? '' })
    default:
      return t(`explain.group.${n.kind}`)
  }
}

/**
 * The token tree as indented, localised lines: one line per atom, a header
 * line per group or alternative with its contents one level deeper. Runs of
 * plain characters are joined into one "the text …" line.
 */
export function explain(root: Node, ctx: ExplainContext): ExplainLine[] {
  const { t } = ctx
  const out: ExplainLine[] = []

  function sequence(items: Node[], depth: number): void {
    let run = ''
    const flush = () => {
      if (!run) return
      const chars = [...run]
      out.push({
        depth,
        text:
          chars.length === 1
            ? t('explain.char', { char: showChar(run) })
            : t('explain.text', { text: chars.map(showChar).join('') }),
      })
      run = ''
    }
    for (const item of items) {
      if (item.type === 'char') {
        run += item.value
        continue
      }
      flush()
      visit(item, depth)
    }
    flush()
  }

  function visit(n: Node, depth: number, suffix = ''): void {
    switch (n.type) {
      case 'sequence':
        if (n.items.length === 0 && depth === 0 && !suffix) {
          out.push({ depth, text: t('explain.empty') })
          return
        }
        sequence(n.items, depth)
        return
      case 'alternation':
        out.push({ depth, text: t('explain.alternation') + suffix })
        n.branches.forEach((b, i) => {
          out.push({ depth: depth + 1, text: t('explain.alternative', { n: i + 1 }) })
          if (b.items.length === 0) out.push({ depth: depth + 2, text: t('explain.nothing') })
          else sequence(b.items, depth + 2)
        })
        return
      case 'group': {
        const header = groupHeader(n, t)
        out.push({ depth, text: suffix ? `${header.replace(/:$/, '')}${suffix}:` : header })
        const body = n.body
        if (body.type === 'sequence' && body.items.length === 0)
          out.push({ depth: depth + 1, text: t('explain.nothing') })
        else visit(body, depth + 1)
        return
      }
      case 'quantifier': {
        const q = `, ${quantifierText(n, t)}`
        const body = n.body
        if (body.type === 'group' || body.type === 'alternation') visit(body, depth, q)
        else out.push({ depth, text: `${atomText(body, ctx)}${q}` })
        return
      }
      default:
        out.push({ depth, text: atomText(n, ctx) + suffix })
    }
  }

  visit(root, 0)
  return out
}
