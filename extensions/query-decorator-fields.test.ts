/**
 * Regression guard: with define-semantics class fields (target ESNext), a
 * non-`declare` field under `@query(...)` emits an own property that shadows the
 * decorator's prototype getter, so it is always `undefined` at runtime.
 * Decorated query fields must be written as `declare`.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIRS = ['extensions', 'packages'].map((d) => join(ROOT, d))
const SKIP = new Set(['node_modules', 'dist', 'dist-electron', 'release'])

function* tsFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* tsFiles(p)
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) yield p
  }
}

describe('@query decorated fields', () => {
  it('are all `declare` fields (otherwise they are shadowed and always undefined)', () => {
    const offenders: string[] = []
    const pattern =
      /@(?:query|queryDecorator|queryAll|queryAsync)\([^)]*\)\s*\n\s*(?!declare\b)((?:private|protected|public|readonly|\s)*\w+[!?]?\s*:)/g
    for (const dir of DIRS) {
      for (const file of tsFiles(dir)) {
        const src = readFileSync(file, 'utf8')
        for (const m of src.matchAll(pattern)) {
          const line = src.slice(0, m.index).split('\n').length + 1
          offenders.push(`${relative(ROOT, file)}:${line}  ${m[1].trim()}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
