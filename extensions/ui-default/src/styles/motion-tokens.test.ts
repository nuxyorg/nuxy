// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const BASE_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'base.css'), 'utf8')

describe('motion tokens in base.css', () => {
  it('defines duration, ease, and distance tokens on :root', () => {
    expect(BASE_CSS).toMatch(/--motion-duration-fast:\s*100ms/)
    expect(BASE_CSS).toMatch(/--motion-duration-normal:\s*150ms/)
    expect(BASE_CSS).toMatch(/--motion-duration-moderate:\s*200ms/)
    expect(BASE_CSS).toMatch(/--motion-ease-out:\s*cubic-bezier\(0\.16,\s*1,\s*0\.3,\s*1\)/)
    expect(BASE_CSS).toMatch(/--motion-ease-standard:\s*cubic-bezier\(0\.4,\s*0,\s*0\.2,\s*1\)/)
    expect(BASE_CSS).toMatch(/--motion-ease-in:\s*cubic-bezier\(0\.4,\s*0,\s*1,\s*1\)/)
    expect(BASE_CSS).toMatch(/--motion-distance:\s*1\b/)
  })

  it('zeroes duration tokens under data-animations=off (inherits into shadow roots)', () => {
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]off['"]\]\s*\{[^}]*--motion-duration-fast:\s*0ms/s
    )
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]off['"]\]\s*\{[^}]*--motion-duration-normal:\s*0ms/s
    )
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]off['"]\]\s*\{[^}]*--motion-duration-moderate:\s*0ms/s
    )
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]off['"]\]\s*\{[^}]*--motion-distance:\s*0/s
    )
  })

  it('collapses --motion-distance and transform duration under reduced', () => {
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]reduced['"]\]\s*\{[^}]*--motion-distance:\s*0/s
    )
    expect(BASE_CSS).toMatch(
      /:root\[data-animations=['"]reduced['"]\]\s*\{[^}]*--motion-transform-duration:\s*0ms/s
    )
  })

  it('indicator styles transition height/width with --motion-transform-duration (snaps under reduced)', () => {
    const list = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../components/List/nuxy-list.ts'),
      'utf8'
    )
    const grid = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../components/Grid/nuxy-grid.ts'),
      'utf8'
    )
    expect(list).toMatch(
      /height\s+var\(--motion-transform-duration\)\s+var\(--motion-ease-standard\)/
    )
    expect(grid).toMatch(
      /width\s+var\(--motion-transform-duration\)\s+var\(--motion-ease-standard\)/
    )
    expect(grid).toMatch(
      /height\s+var\(--motion-transform-duration\)\s+var\(--motion-ease-standard\)/
    )
  })
})
