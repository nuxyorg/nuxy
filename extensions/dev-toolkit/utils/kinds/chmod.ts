// cspell:words dlcbps ugoa
import type { Conversion, ConversionContext, Kind } from '../../types.ts'

const OCTAL = /^0?([0-7])?([0-7]{3})$/
const SYMBOLIC = /^[-dlcbps]?([r-][w-][xsS-])([r-][w-][xsS-])([r-][w-][xtT-])$/
const CHANGE = /^[ugoa]*[+=-][rwxXst]*(?:,[ugoa]*[+=-][rwxXst]*)*$/

/**
 * Modes people actually type: these score high enough to win over other 3-digit kinds.
 * 400 and 500 are left out on purpose: as HTTP statuses they are asked for more often.
 */
const COMMON = new Set([
  0o440, 0o444, 0o550, 0o555, 0o600, 0o640, 0o644, 0o660, 0o664, 0o666, 0o700, 0o750, 0o755, 0o770,
  0o775, 0o777,
])

function parseOctal(input: string): number | null {
  return OCTAL.test(input) ? parseInt(input, 8) : null
}

function parseSymbolic(input: string): number | null {
  const m = SYMBOLIC.exec(input)
  if (!m) return null
  let mode = 0
  const triplets = [m[1], m[2], m[3]]
  triplets.forEach((tri, i) => {
    const shift = (2 - i) * 3
    if (tri[0] === 'r') mode |= 4 << shift
    if (tri[1] === 'w') mode |= 2 << shift
    if ('xst'.includes(tri[2])) mode |= 1 << shift
    if ('sStT'.includes(tri[2])) mode |= [0o4000, 0o2000, 0o1000][i]
  })
  return mode
}

export function toSymbolic(mode: number): string {
  const special = [0o4000, 0o2000, 0o1000]
  return [0, 1, 2]
    .map((i) => {
      const bits = (mode >> ((2 - i) * 3)) & 7
      const x = bits & 1
      const sp = (mode & special[i]) !== 0
      const exec = sp ? (i === 2 ? (x ? 't' : 'T') : x ? 's' : 'S') : x ? 'x' : '-'
      return `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${exec}`
    })
    .join('')
}

const toOctal = (mode: number) =>
  mode > 0o777 ? mode.toString(8).padStart(4, '0') : mode.toString(8).padStart(3, '0')

const WHO_SHIFT: Record<string, number> = { u: 6, g: 3, o: 0 }

/** Applies `u+x,go-w`-style changes to `mode` (no umask: a missing "who" means everyone). */
export function applyChmod(mode: number, change: string): number {
  let out = mode
  for (const clause of change.split(',')) {
    const m = /^([ugoa]*)([+=-])([rwxXst]*)$/.exec(clause)
    if (!m) continue
    const who = (m[1] || 'a').replace('a', 'ugo')
    const [, , op, perms] = m
    for (const w of new Set(who)) {
      const shift = WHO_SHIFT[w]
      let bits = 0
      if (perms.includes('r')) bits |= 4
      if (perms.includes('w')) bits |= 2
      if (perms.includes('x') || (perms.includes('X') && (mode & 0o111) !== 0)) bits |= 1
      let special = 0
      if (perms.includes('s') && w === 'u') special |= 0o4000
      if (perms.includes('s') && w === 'g') special |= 0o2000
      if (perms.includes('t') && w === 'o') special |= 0o1000
      const mask = (7 << shift) | special
      const value = (bits << shift) | special
      if (op === '+') out |= value
      else if (op === '-') out &= ~value
      else out = (out & ~mask) | value
    }
  }
  return out
}

function who(mode: number, shift: number, ctx: ConversionContext): string {
  const bits = (mode >> shift) & 7
  const names = [
    bits & 4 && ctx.t('chmod.read'),
    bits & 2 && ctx.t('chmod.write'),
    bits & 1 && ctx.t('chmod.execute'),
  ].filter(Boolean)
  return names.length ? names.join(', ') : ctx.t('chmod.none')
}

function modeConversions(
  mode: number,
  from: 'octal' | 'symbolic',
  ctx: ConversionContext
): Conversion[] {
  const { t } = ctx
  const list: Conversion[] = [
    from === 'octal'
      ? { id: 'symbolic', label: t('chmod.symbolic'), run: () => toSymbolic(mode) }
      : { id: 'octal', label: t('chmod.octal'), run: () => toOctal(mode), inline: true },
    { id: 'owner', label: t('chmod.owner'), run: () => who(mode, 6, ctx) },
    { id: 'group', label: t('chmod.group'), run: () => who(mode, 3, ctx) },
    { id: 'others', label: t('chmod.others'), run: () => who(mode, 0, ctx) },
  ]
  const special = [
    mode & 0o4000 && t('chmod.setuid'),
    mode & 0o2000 && t('chmod.setgid'),
    mode & 0o1000 && t('chmod.sticky'),
  ].filter(Boolean)
  if (special.length) {
    list.push({ id: 'special', label: t('chmod.special'), run: () => special.join(', ') })
  }
  list.push({
    id: 'command',
    label: t('chmod.command'),
    run: () => `chmod ${toOctal(mode)} <file>`,
  })
  return list
}

function explainChange(change: string, ctx: ConversionContext): string {
  const { t } = ctx
  const sep = t('cron.listSeparator')
  return change
    .split(',')
    .map((clause) => {
      const m = /^([ugoa]*)([+=-])([rwxXst]*)$/.exec(clause)!
      const whoText = [...new Set(m[1] || 'a')].map((w) => t(`chmod.who.${w}`)).join(sep)
      const perms = [
        m[3].includes('r') && t('chmod.read'),
        m[3].includes('w') && t('chmod.write'),
        /[xX]/.test(m[3]) && t('chmod.execute'),
        m[3].includes('s') && (m[1].includes('g') ? t('chmod.setgid') : t('chmod.setuid')),
        m[3].includes('t') && t('chmod.sticky'),
      ].filter(Boolean)
      const permsText = perms.length ? perms.join(sep) : t('chmod.none')
      const op = m[2] === '+' ? 'add' : m[2] === '-' ? 'remove' : 'set'
      return t(`chmod.op.${op}`, { perms: permsText, who: whoText })
    })
    .join('; ')
}

const BASES = [0o644, 0o755]

export const chmodKind: Kind = {
  kind: 'chmod',

  detect(input) {
    if (SYMBOLIC.test(input)) return 0.95
    if (CHANGE.test(input) && /[rwxXst]/.test(input)) return 0.8
    const mode = parseOctal(input)
    if (mode === null) return 0
    return COMMON.has(mode) ? 0.78 : 0.55
  },

  conversions(input, ctx): Conversion[] {
    const symbolic = parseSymbolic(input)
    if (symbolic !== null) return modeConversions(symbolic, 'symbolic', ctx)
    if (CHANGE.test(input) && /[rwxXst]/.test(input)) {
      const { t } = ctx
      return [
        { id: 'explain', label: t('chmod.explain'), run: () => explainChange(input, ctx) },
        ...BASES.map((base): Conversion => {
          const from = toOctal(base)
          return {
            id: `applied:${from}`,
            label: t('chmod.applied', { mode: from }),
            run: () => {
              const next = applyChmod(base, input)
              return `${toOctal(next)} (${toSymbolic(next)})`
            },
          }
        }),
      ]
    }
    const mode = parseOctal(input)
    return mode === null ? [] : modeConversions(mode, 'octal', ctx)
  },
}
