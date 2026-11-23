import type { Filter, Proto } from '../types.ts'

/** Where `free` starts looking when no port is given. */
export const FREE_DEFAULT = 3000

const INVALID: Filter = { type: 'invalid', reason: 'port' }

function port(text: string): number | null {
  const m = /^:?(\d{1,6})$/.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 && n <= 65535 ? n : NaN
}

/**
 * The omnibar text → what to list:
 * empty, `3000` / `:3000`, `3000-3010`, `node`, `pid 4120`, `tcp` / `udp` (alone or combined:
 * `udp 53`), `free` / `free 3000`. Out-of-range ports are `invalid`.
 */
export function parseQuery(query: string): Filter {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  let proto: Proto | null = null
  const rest = words.filter((w) => {
    if ((w === 'tcp' || w === 'udp') && proto === null) {
      proto = w
      return false
    }
    return true
  })
  if (rest.length === 0) return { type: 'all', proto }

  const [head, ...tail] = rest
  if (head === 'free' && tail.length <= 1 && proto === null) {
    if (tail.length === 0) return { type: 'free', from: FREE_DEFAULT }
    const p = port(tail[0])
    if (p !== null) return Number.isNaN(p) ? INVALID : { type: 'free', from: p }
  }

  const pidMatch = /^pid(?::(\d+))?$/.exec(head)
  if (pidMatch) {
    const digits = pidMatch[1] ?? (tail.length === 1 && /^\d+$/.test(tail[0]) ? tail[0] : null)
    if (digits !== null && (pidMatch[1] === undefined ? tail.length === 1 : tail.length === 0)) {
      const pid = Number(digits)
      return pid > 0 ? { type: 'pid', pid, proto } : INVALID
    }
  }

  if (rest.length === 1) {
    const single = port(head)
    if (single !== null) {
      return Number.isNaN(single) ? INVALID : { type: 'port', from: single, to: single, proto }
    }
    const range = /^:?(\d{1,6})-(\d{1,6})$/.exec(head)
    if (range) {
      const a = Number(range[1])
      const b = Number(range[2])
      if (a < 1 || b < 1 || a > 65535 || b > 65535) return INVALID
      return { type: 'port', from: Math.min(a, b), to: Math.max(a, b), proto }
    }
  }

  return { type: 'text', text: rest.join(' '), proto }
}

/** The provider answers only explicit port questions: `:8080` or `port 8080`. */
export function portFromEvalText(text: string): number | null {
  const m = /^\s*(?::|port\s+)(\d{1,5})\s*$/i.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 && n <= 65535 ? n : null
}
