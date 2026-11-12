import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8')

/** Declarations of the `.nuxy-section-header__action` rule in `source`. */
function actionRule(source: string): string {
  const start = source.indexOf('.nuxy-section-header__action {')
  expect(start).toBeGreaterThan(-1)
  const open = source.indexOf('{', start)
  return source.slice(open + 1, source.indexOf('}', open))
}

describe('nuxy-section-header action area', () => {
  // A loading spinner appearing in the action slot used to grow the header by
  // 4px, making result lists bounce while typing.
  for (const file of ['./nuxy-section-header.ts', './index.css']) {
    it(`${file}: the action slot never changes the header height`, () => {
      const rule = actionRule(read(file))
      expect(rule).toMatch(/height:\s*0/)
      expect(rule).toMatch(/overflow:\s*visible/)
    })
  }
})
