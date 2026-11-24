// cspell:words imsx
// cspell:words aftertext allcaptures caseless dotall
import type { Match } from '../../types.ts'
import { byteToUtf16 } from '../text.ts'

export type EngineParse =
  | { ok: true; matches: Match[]; truncated?: boolean }
  | { ok: false; error: string; limit?: boolean }

const MODIFIERS: Record<string, string> = {
  i: 'caseless',
  m: 'multiline',
  s: 'dotall',
  x: 'extended',
}

function hex(s: string): string {
  return [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function printable(cp: number): boolean {
  return cp >= 0x20 && cp < 0x7f
}

/**
 * pcre2test input: the pattern in hex (no delimiter or escaping issues) and
 * the whole text as one subject line, every non-printable, space and
 * backslash as `\x{…}` (pcre2test strips spaces at the ends and reads escapes).
 */
export function pcre2testInput(source: string, flags: string, text: string): string {
  const mods = ['hex', 'utf', 'aftertext', 'allcaptures']
  if (flags.includes('g')) mods.push('global')
  for (const f of 'imsx') if (flags.includes(f)) mods.push(MODIFIERS[f])
  let subject = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    subject += printable(cp) && ch !== ' ' && ch !== '\\' ? ch : `\\x{${cp.toString(16)}}`
  }
  return `/${hex(source)}/${mods.join(',')}\n${subject}\n`
}

/** How many characters pcre2test prints for `s` (non-printables as `\x{hh}`). */
export function pcreEncodedLength(s: string): number {
  let n = 0
  for (const ch of s) {
    const cp = ch.codePointAt(0)!
    n += printable(cp) ? 1 : 4 + Math.max(2, cp.toString(16).length)
  }
  return n
}

function decode(s: string): string {
  return s.replace(/\\x\{([0-9a-f]+)\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
}

/**
 * Parses pcre2test output. pcre2test prints no offsets, so each match is
 * placed from its printed after-text (`0+`): the encoded lengths of the
 * text's suffixes are known, which also makes literal backslashes harmless.
 */
export function parsePcre2test(
  stdout: string,
  text: string,
  names: Array<string | null>
): EngineParse {
  const failed = /^Failed: error (-?\d+)(?: at offset (\d+))?: (.*)$/m.exec(stdout)
  if (failed) {
    if (failed[1] === '-47' || /limit/.test(failed[3]))
      return { ok: false, error: failed[3], limit: true }
    return { ok: false, error: failed[2] ? `${failed[3]} (offset ${failed[2]})` : failed[3] }
  }
  // Suffix encoded lengths, per code point boundary (UTF-16 offsets).
  const bounds: number[] = [0]
  for (const ch of text) bounds.push(bounds[bounds.length - 1] + ch.length)
  const suffixLen = new Map<number, number>()
  let acc = 0
  const chars = [...text]
  suffixLen.set(text.length, 0)
  for (let i = chars.length - 1; i >= 0; i--) {
    acc += pcreEncodedLength(chars[i])
    suffixLen.set(bounds[i], acc)
  }
  const endFor = new Map<number, number>()
  for (const [offset, len] of suffixLen) endFor.set(len, offset)

  const matches: Match[] = []
  let cur: { printed: string; after: string | null; groups: Array<string | null> } | null = null
  const finish = () => {
    if (!cur || cur.after === null) return
    const end = endFor.get(cur.after.length)
    if (end === undefined) return
    let start = end
    let len = 0
    const target = cur.printed.length
    while (len < target && start > 0) {
      const ch = String.fromCodePoint(
        text.codePointAt(start - 1 - (isLowSurrogate(text, start - 1) ? 1 : 0))!
      )
      start -= ch.length
      len += pcreEncodedLength(ch)
    }
    matches.push({
      start,
      end,
      text: text.slice(start, end),
      groups: cur.groups.map((v, i) => ({
        index: i + 1,
        name: names[i] ?? null,
        value: v,
        start: null,
        end: null,
      })),
    })
  }
  for (const line of stdout.split('\n')) {
    let m: RegExpExecArray | null
    if ((m = /^ {0,2}0: ?(.*)$/.exec(line))) {
      finish()
      cur = { printed: m[1], after: null, groups: [] }
    } else if (cur && (m = /^ 0\+ ?(.*)$/.exec(line))) {
      cur.after = m[1]
    } else if (cur && (m = /^ *(\d+): ?(.*)$/.exec(line))) {
      cur.groups.push(m[2] === '<unset>' ? null : decode(m[2]))
    }
  }
  finish()
  return { ok: true, matches }
}

function isLowSurrogate(s: string, i: number): boolean {
  const c = s.charCodeAt(i)
  return c >= 0xdc00 && c <= 0xdfff && i > 0
}

/** grep -P has no flag options besides -i: the rest go inline. */
export function grepPattern(source: string, flags: string): string {
  const f = [...'imsx'].filter((x) => flags.includes(x)).join('')
  return f ? `(?${f})${source}` : source
}

/** `grep -P -z -o -b` output: `byteOffset:match\0` per match. */
export function parseGrep(stdout: string, text: string, global: boolean): Match[] {
  const toU = byteToUtf16(text)
  const out: Match[] = []
  for (const rec of stdout.split('\0')) {
    if (!rec) continue
    const colon = rec.indexOf(':')
    if (colon < 0) continue
    const byte = Number(rec.slice(0, colon))
    const value = rec.slice(colon + 1)
    const start = toU(byte)
    out.push({ start, end: start + value.length, text: value, groups: [] })
    if (!global) break
  }
  return out
}
