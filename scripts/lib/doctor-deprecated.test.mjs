import { describe, expect, it } from 'vitest'
import { findDeprecatedUsages } from './doctor-deprecated.mjs'

const DEPRECATED = [
  { tag: 'nuxy-modal', reason: 'overlay', replacement: 'the Ctrl+K palette' },
  { tag: 'nuxy-code', reason: 'unused', replacement: 'nuxy-markdown-text' },
]

function scan(files) {
  return findDeprecatedUsages(Object.keys(files), (p) => files[p], DEPRECATED)
}

describe('findDeprecatedUsages', () => {
  it('reports template tags with file and line', () => {
    const hits = scan({ 'extensions/a/x.ts': 'const a = 1\nhtml`<nuxy-modal open></nuxy-modal>`' })
    expect(hits).toEqual([
      expect.objectContaining({ file: 'extensions/a/x.ts', line: 2, tag: 'nuxy-modal' }),
    ])
  })

  it('reports tag names in strings (createElement, selectors)', () => {
    const hits = scan({ 'extensions/a/x.ts': "document.createElement('nuxy-modal')" })
    expect(hits.map((h) => h.tag)).toEqual(['nuxy-modal'])
  })

  it('does not confuse a deprecated tag with a longer kept one', () => {
    expect(
      scan({ 'extensions/a/x.ts': 'html`<nuxy-code-block code="x"></nuxy-code-block>`' })
    ).toEqual([])
  })

  it('skips the UI kit itself and the gallery', () => {
    expect(
      scan({
        'extensions/ui-default/src/components/Modal/nuxy-modal.ts': "customElement('nuxy-modal')",
        'extensions/ui-gallery/demos.ts': 'html`<nuxy-modal></nuxy-modal>`',
      })
    ).toEqual([])
  })

  it('names the replacement in the message', () => {
    const [hit] = scan({ 'src/renderer/x.ts': '<nuxy-code>' })
    expect(hit.message).toContain('nuxy-markdown-text')
  })
})
