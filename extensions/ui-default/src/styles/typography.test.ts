// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import { baseRootTokens } from './token-fallbacks.ts'
import { findDeclarations, liveSourceFiles } from './token-usage.ts'
import { DEPRECATED_TAGS } from '../deprecated.ts'

const SRC = join(__dirname, '..')
const COMPONENTS = join(SRC, 'components')
const BASE_CSS = readFileSync(join(__dirname, 'base.css'), 'utf8')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** A file whose every custom element is deprecated is out of scope (they stay as-is). */
function onlyDeprecated(text: string): boolean {
  const tags = [...text.matchAll(/@customElement\('([^']+)'\)/g)].map((m) => m[1])
  return tags.length > 0 && tags.every((t) => DEPRECATED_TAGS.has(t))
}

const read = (p: string) => readFileSync(p, 'utf8')
const live = liveSourceFiles(walk(SRC), read).filter(
  (p) => p.startsWith(COMPONENTS) && !onlyDeprecated(read(p))
)

/** Literal sizes that are legitimate, path relative to components/. */
const ALLOW: Record<string, string> = {
  // Initials scale with the computed avatar size (inline style, not CSS).
  'Avatar/nuxy-avatar-group.ts': 'size-derived inline style',
}

describe('typography scale', () => {
  it('base.css defines the full scale on :root', () => {
    const tokens = baseRootTokens(BASE_CSS)
    for (const t of ['xs', 'sm', 'md', 'body', 'lg', 'xl', '2xl', '3xl']) {
      expect(tokens.has(`--font-${t}`), t).toBe(true)
    }
  })

  it('has no duplicate --font-size-* tokens', () => {
    expect(BASE_CSS).not.toMatch(/--font-size-(xs|sm|lg)\s*:/)
  })

  it('scans live, non-deprecated component sources', () => {
    expect(live.some((p) => p.endsWith('Heading/nuxy-heading.ts'))).toBe(true)
    expect(live.some((p) => p.endsWith('Avatar/nuxy-avatar.ts'))).toBe(false)
  })

  it('component CSS uses scale tokens, never px/rem font-size literals', () => {
    const offenders: string[] = []
    for (const file of live) {
      const rel = relative(COMPONENTS, file)
      if (ALLOW[rel]) continue
      for (const d of findDeclarations(read(file))) {
        if (d.property === 'font-size' && /\d(px|rem)\b/.test(d.value)) {
          offenders.push(`${rel}:${d.line} font-size: ${d.value}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('explicit body size', () => {
  it('base.css sets body text to --font-md, so unsized text never falls back to 16px', () => {
    const body = BASE_CSS.match(/(^|\n)body\s*\{([^}]*)\}/)?.[2] ?? ''
    expect(body).toMatch(/font-size:\s*var\(--font-md\)/)
  })
})

describe('explicit body size for content containers', () => {
  it.each([
    ['nuxy-card-body', '../components/Card/nuxy-card.ts'],
    ['nuxy-scroll-area', '../components/ScrollArea/nuxy-scroll-area.ts'],
  ])('%s sets font-size: var(--font-md) on its host', async (tag, path) => {
    await import(path)
    const ctor = customElements.get(tag) as unknown as { styles: { cssText: string } }
    const host = String(ctor.styles.cssText).match(/:host\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(host).toMatch(/font-size:\s*var\(--font-md\)/)
  })
})
