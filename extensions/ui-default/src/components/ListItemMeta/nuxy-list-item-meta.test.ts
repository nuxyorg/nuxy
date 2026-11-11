// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { NuxyListItemMetaElement } from './nuxy-list-item-meta.ts'

const shadowCss = (NuxyListItemMetaElement.styles as { cssText: string }).cssText
const lightCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.css'), 'utf8')

const block = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  return css.slice(start, css.indexOf('}', start))
}

describe('nuxy-list-item-meta', () => {
  for (const [name, css] of [
    ['shadow styles', shadowCss],
    ['index.css', lightCss],
  ]) {
    it(`${name}: always truncates to one line with an ellipsis (not only in uniform lists)`, () => {
      const text = block(css, '.nuxy-list-item-meta__text')
      for (const decl of [
        'display: block',
        'min-width: 0',
        'white-space: nowrap',
        'overflow: hidden',
        'text-overflow: ellipsis',
      ]) {
        expect(text).toContain(decl)
      }
      const host = block(css, name === 'index.css' ? '.nuxy-list-item-meta' : ':host')
      expect(host).toContain('min-width: 0')
    })
  }
})
