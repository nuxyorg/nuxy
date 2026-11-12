import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import { baseRootTokens, findVarCalls } from './token-fallbacks.ts'

const SRC = join(__dirname, '..')
const BASE_CSS = readFileSync(join(__dirname, 'base.css'), 'utf8')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    if (/\.test\.ts$/.test(name)) return []
    return /\.(css|ts)$/.test(name) ? [path] : []
  })
}

describe('baseRootTokens', () => {
  it('reads the custom properties declared in the :root block', () => {
    const tokens = baseRootTokens(':root {\n  --a: 1px;\n  --b-c: red;\n}\nbody { --x: 1; }')
    expect([...tokens].sort()).toEqual(['--a', '--b-c'])
  })

  it('finds the real base.css tokens', () => {
    const tokens = baseRootTokens(BASE_CSS)
    expect(tokens.has('--text-primary')).toBe(true)
    expect(tokens.has('--border')).toBe(true)
  })
})

describe('findVarCalls', () => {
  it('parses var() with nested fallbacks', () => {
    expect(findVarCalls('a: var(--x, var(--y, rgba(0, 0, 0, 0.5))); b: var(--z)')).toEqual([
      { name: '--x', fallback: 'var(--y, rgba(0, 0, 0, 0.5))', start: 3, end: 41 },
      { name: '--y', fallback: 'rgba(0, 0, 0, 0.5)', start: 12, end: 40 },
      { name: '--z', fallback: null, start: 46, end: 54 },
    ])
  })
})

describe('ui-default token fallbacks', () => {
  it('has no fallback for a token that base.css always defines on :root (dead code)', () => {
    const defined = baseRootTokens(BASE_CSS)
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      if (file.endsWith('base.css')) continue
      const text = readFileSync(file, 'utf8')
      for (const call of findVarCalls(text)) {
        if (call.fallback !== null && defined.has(call.name)) {
          offenders.push(`${relative(SRC, file)}: var(${call.name}, ${call.fallback})`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('only uses fallback-less var() for tokens base.css defines or the same file declares', () => {
    const defined = baseRootTokens(BASE_CSS)
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      if (file.endsWith('base.css') || file.endsWith('token-fallbacks.ts')) continue
      const text = readFileSync(file, 'utf8')
      const local = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
      for (const call of findVarCalls(text)) {
        if (call.fallback === null && !defined.has(call.name) && !local.has(call.name)) {
          offenders.push(`${relative(SRC, file)}: var(${call.name})`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
