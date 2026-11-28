import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')

/** Declarations of the `.nuxy-section-header__<part>` rule in `source`. */
function rule(source: string, part: string): string {
  const start = source.indexOf(`.nuxy-section-header__${part} {`)
  expect(start).toBeGreaterThan(-1)
  const open = source.indexOf('{', start)
  return source.slice(open + 1, source.indexOf('}', open))
}

describe('nuxy-section-header action area', () => {
  // A loading spinner appearing in the action slot used to grow the header by
  // 4px, making result lists bounce while typing.
  for (const file of ['./nuxy-section-header.ts', './index.css']) {
    it(`${file}: the action slot never changes the header height`, () => {
      const r = rule(read(file), 'action')
      expect(r).toMatch(/height:\s*0/)
      expect(r).toMatch(/overflow:\s*visible/)
    })
  }
})

describe('nuxy-section-header text', () => {
  // In a narrow panel (e.g. Beaver's middle column) the label and the
  // description each wrapped onto two lines, which looked broken.
  for (const file of ['./nuxy-section-header.ts', './index.css']) {
    for (const part of ['label', 'desc']) {
      it(`${file}: ${part} stays on one line and truncates`, () => {
        const r = rule(read(file), part)
        expect(r).toMatch(/white-space:\s*nowrap/)
        expect(r).toMatch(/overflow:\s*hidden/)
        expect(r).toMatch(/text-overflow:\s*ellipsis/)
        expect(r).toMatch(/min-width:\s*0/)
      })
    }
  }
})
