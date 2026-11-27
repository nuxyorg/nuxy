import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('../frontend.ts', import.meta.url)), 'utf8')

describe('status bar glance', () => {
  it('renders on the right of the status bar with the summary text style', () => {
    expect(source).toContain('class="nuxy-shell-footer__summary nuxy-shell-footer__glance"')
  })

  it('has a compact form: one icon + short value per source', () => {
    expect(source).toContain('nuxy-shell-footer__glance-chip')
    expect(source).toMatch(/chip\.icon[\s\S]{0,120}<nuxy-icon/)
    expect(source).toContain('chip.short')
  })

  it('compact icons match the text: full color, text-weight stroke, sized in em', () => {
    const icons = source.match(/<nuxy-icon[^>]*class="nuxy-shell-footer__icon"[^>]*>/g) ?? []
    expect(icons).toHaveLength(2) // summary + glance chip
    for (const tag of icons) {
      expect(tag).toContain('opacity="1"')
      expect(tag).toContain('stroke-width="2"')
      expect(tag).toMatch(/size="[\d.]+em"/)
    }
  })

  it('compact icons sit on the text baseline, centred on the digits (not the line box)', () => {
    const start = source.indexOf('.nuxy-shell-footer__icon {')
    expect(start).toBeGreaterThan(-1)
    const rule = source.slice(start, source.indexOf('}', start))
    expect(rule).toMatch(/vertical-align:\s*-[\d.]+em/)
  })

  it('the left summary also has a compact form (icon + count)', () => {
    expect(source).toContain('nuxy-shell-footer__summary--compact')
  })

  it('no longer has a selectable glance row in the list', () => {
    expect(source).not.toContain('.nuxy-shell-glance')
    expect(source).not.toContain('renderGlanceRow')
  })
})

describe('status bar summary text', () => {
  it('both summary variants ("N tools · M themes", "N extensions loaded") share one span', () => {
    const uses = source.split('class="nuxy-shell-footer__summary"').length - 1
    expect(uses).toBe(1)
    expect(source).toContain("t('footer.extensionsLoaded'")
    expect(source).toContain("t('footer.tools'")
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

describe('typed text never drives the main-screen width', () => {
  it('row subtitles (which often quote the query) have no intrinsic width', () => {
    // Actions like "Ask Ollama" echo the query in their subtitle; with the auto
    // width measuring max-content, every typed letter widened the window.
    const start = source.indexOf('.nuxy-shell-results-panel nuxy-list-item-meta {')
    expect(start).toBeGreaterThan(-1)
    const rule = source.slice(start, source.indexOf('}', start))
    expect(rule).toMatch(/contain:\s*inline-size/)
  })
})
