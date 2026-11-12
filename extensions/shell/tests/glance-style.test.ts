import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('../frontend.ts', import.meta.url)), 'utf8')

describe('status bar glance', () => {
  it('renders on the right of the status bar with the summary text style', () => {
    expect(source).toContain('class="nuxy-shell-footer__summary nuxy-shell-footer__glance"')
  })

  it('no longer has a selectable glance row in the list', () => {
    expect(source).not.toContain('.nuxy-shell-glance')
    expect(source).not.toContain('renderGlanceRow')
  })
})

describe('status bar summary text', () => {
  it('both summary variants use the summary class', () => {
    const uses = source.split('class="nuxy-shell-footer__summary"').length - 1
    expect(uses).toBe(2) // "N tools · M themes" and "N extensions loaded"
  })

  it('does not trim the text box (it clipped descenders and digit tops)', () => {
    expect(source).not.toMatch(/text-box:\s*trim/)
  })
})

describe('status bar never drives the window width', () => {
  /** Declarations of the first rule whose selector is exactly `selector`. */
  const rule = (selector: string): string => {
    const start = source.indexOf(`${selector} {`)
    expect(start, `rule for ${selector}`).toBeGreaterThan(-1)
    const open = source.indexOf('{', start)
    return source.slice(open + 1, source.indexOf('}', open))
  }

  it('the footer has no intrinsic width (auto width follows omnibar + list only)', () => {
    expect(rule('.nuxy-shell-footer')).toMatch(/contain:\s*inline-size/)
  })

  it('the left summary shrinks with an ellipsis instead of widening the window', () => {
    const summary = rule('.nuxy-shell-footer__summary')
    expect(summary).toMatch(/overflow:\s*hidden/)
    expect(summary).toMatch(/text-overflow:\s*ellipsis/)
  })
})
