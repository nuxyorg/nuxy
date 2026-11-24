import type { Match, MatchRequest, MatchResult, ReplaceResult } from '../types.ts'

export interface MatchKernel {
  runMatch(req: MatchRequest): MatchResult
  buildReplacement(text: string, matches: Match[], template: string): ReplaceResult
  captureNames(source: string): Array<string | null>
}

/**
 * The matcher, as one self-contained function: the worker source is
 * `createMatchKernel.toString()`, so nothing in here may refer to anything
 * outside it (imports, module constants, other functions).
 */
export function createMatchKernel(): MatchKernel {
  /** Names of the capture groups in order (null for unnamed ones). */
  function captureNames(source: string): Array<string | null> {
    const names: Array<string | null> = []
    let inClass = false
    for (let i = 0; i < source.length; i++) {
      const c = source[i]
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
      if (c !== '(') continue
      if (source[i + 1] !== '?') {
        names.push(null)
        continue
      }
      const named = /^\(\?(?:P?<([A-Za-z_][\w]*)>|'([A-Za-z_]\w*)')/.exec(source.slice(i))
      if (named) names.push(named[1] ?? named[2])
    }
    return names
  }

  /** `String.prototype.replace` substitution, with the changed spans. */
  function buildReplacement(text: string, matches: Match[], template: string): ReplaceResult {
    const groupCount = matches.length ? matches[0].groups.length : 0
    const hasNames = matches.some((m) => m.groups.some((g) => g.name !== null))
    function expand(m: Match): string {
      let out = ''
      for (let i = 0; i < template.length; i++) {
        const c = template[i]
        if (c !== '$' || i + 1 >= template.length) {
          out += c
          continue
        }
        const n = template[i + 1]
        if (n === '$') {
          out += '$'
          i++
        } else if (n === '&') {
          out += m.text
          i++
        } else if (n === '`') {
          out += text.slice(0, m.start)
          i++
        } else if (n === "'") {
          out += text.slice(m.end)
          i++
        } else if (n >= '0' && n <= '9') {
          const two = template.slice(i + 1, i + 3)
          const twoNum = /^\d\d$/.test(two) ? Number(two) : -1
          const oneNum = Number(n)
          if (twoNum >= 1 && twoNum <= groupCount) {
            out += m.groups[twoNum - 1].value ?? ''
            i += 2
          } else if (oneNum >= 1 && oneNum <= groupCount) {
            out += m.groups[oneNum - 1].value ?? ''
            i += 1
          } else out += c
        } else if (n === '<' && hasNames) {
          const close = template.indexOf('>', i + 2)
          if (close < 0) {
            out += c
            continue
          }
          const name = template.slice(i + 2, close)
          const g = m.groups.find((x) => x.name === name)
          out += g?.value ?? ''
          i = close
        } else out += c
      }
      return out
    }
    let out = ''
    let last = 0
    const spans: Array<{ start: number; end: number }> = []
    for (const m of matches) {
      out += text.slice(last, m.start)
      const rep = expand(m)
      spans.push({ start: out.length, end: out.length + rep.length })
      out += rep
      last = m.end
    }
    out += text.slice(last)
    return { text: out, spans }
  }

  function runMatch(req: MatchRequest): MatchResult {
    const flags = req.flags.includes('d') ? req.flags : `${req.flags}d`
    const re = new RegExp(req.source, flags)
    const names = captureNames(req.source)
    const global = req.flags.includes('g')
    const unicode = req.flags.includes('u') || req.flags.includes('v')
    const text = req.text
    const matches: Match[] = []
    let truncated = false
    let partial = false
    re.lastIndex = 0
    for (;;) {
      if (req.deadline !== undefined && performance.now() > req.deadline) {
        partial = true
        break
      }
      const m = re.exec(text)
      if (!m) break
      if (matches.length >= req.limit) {
        truncated = true
        break
      }
      const indices = (m as RegExpExecArray & { indices?: Array<[number, number] | undefined> })
        .indices
      const groups = []
      for (let i = 1; i < m.length; i++) {
        const span = indices?.[i]
        groups.push({
          index: i,
          name: names[i - 1] ?? null,
          value: m[i] === undefined ? null : m[i],
          start: span ? span[0] : null,
          end: span ? span[1] : null,
        })
      }
      matches.push({ start: m.index, end: m.index + m[0].length, text: m[0], groups })
      if (!global) break
      if (m[0].length === 0) {
        let next = re.lastIndex + 1
        if (unicode) {
          const code = text.charCodeAt(re.lastIndex)
          if (code >= 0xd800 && code <= 0xdbff && re.lastIndex + 1 < text.length) next++
        }
        re.lastIndex = next
        if (re.lastIndex > text.length) break
      }
    }
    const result: MatchResult = {
      matches,
      truncated,
      replaced: req.replacement === null ? null : buildReplacement(text, matches, req.replacement),
    }
    if (partial) result.partial = true
    return result
  }

  return { runMatch, buildReplacement, captureNames }
}

const kernel = createMatchKernel()
export const runMatch = kernel.runMatch
export const buildReplacement = kernel.buildReplacement
export const captureNames = kernel.captureNames

/**
 * The Web Worker body: one message `{ id, req }` in, `{ id, result }` or
 * `{ id, error }` out. Built from the function source, so it is the same code
 * the tests run.
 */
export function matchWorkerSource(): string {
  return `const kernel = (${createMatchKernel.toString()})();
self.onmessage = (e) => {
  const { id, req } = e.data || {};
  try {
    self.postMessage({ id, result: kernel.runMatch(req) });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
`
}
