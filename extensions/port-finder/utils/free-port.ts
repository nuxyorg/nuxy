import type { FreeResult } from '../types.ts'

const MAX_PORT = 65535
/** After 65535 the search continues from the first unprivileged port. */
const WRAP_TO = 1024

/** The first port from `from` (wrapping at 65535) that is not in `used`. */
export function nextFreePort(used: ReadonlySet<number>, from: number): FreeResult {
  const taken: number[] = []
  const span = MAX_PORT - WRAP_TO + 1
  let p = from
  for (let i = 0; i <= span; i++) {
    if (!used.has(p)) return { from, port: p, taken }
    taken.push(p)
    p = p >= MAX_PORT ? WRAP_TO : p + 1
    if (p === from) break
  }
  return { from, port: null, taken }
}
