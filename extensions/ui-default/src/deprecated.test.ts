// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import {
  DEPRECATED_COMPONENTS,
  DEPRECATED_TAGS,
  deprecationMessage,
  installDeprecationWarnings,
} from './deprecated.ts'

describe('DEPRECATED_COMPONENTS', () => {
  it('lists the unused, non keyboard-first components', () => {
    for (const tag of [
      'nuxy-modal',
      'nuxy-alert-dialog',
      'nuxy-dropdown-menu',
      'nuxy-tooltip',
      'nuxy-button',
      'nuxy-icon-button',
      'nuxy-tabs',
      'nuxy-pagination',
      'nuxy-table-container',
      'nuxy-card',
      'nuxy-code',
    ]) {
      expect(DEPRECATED_TAGS.has(tag), tag).toBe(true)
    }
  })

  it('keeps components that are in use', () => {
    for (const tag of [
      'nuxy-copy-button',
      'nuxy-code-block',
      'nuxy-alert',
      'nuxy-empty-state',
      'nuxy-circular-progress',
      'nuxy-list',
      'nuxy-select-box',
      'nuxy-card-body',
    ]) {
      expect(DEPRECATED_TAGS.has(tag), tag).toBe(false)
    }
  })

  it('gives every entry a reason and unique tag', () => {
    const tags = DEPRECATED_COMPONENTS.map((c) => c.tag)
    expect(new Set(tags).size).toBe(tags.length)
    for (const c of DEPRECATED_COMPONENTS) expect(c.reason.length).toBeGreaterThan(0)
  })

  it('formats a message naming the tag and its replacement', () => {
    const msg = deprecationMessage(DEPRECATED_COMPONENTS.find((c) => c.tag === 'nuxy-banner')!)
    expect(msg).toContain('<nuxy-banner>')
    expect(msg).toContain('deprecated')
    expect(msg).toContain('nuxy-alert')
  })
})

describe('installDeprecationWarnings', () => {
  it('wraps define so deprecated elements warn once per tag on connect, others never', () => {
    const connected = vi.fn()
    class Old extends HTMLElement {
      connectedCallback(): void {
        connected()
      }
    }
    class Fine extends HTMLElement {
      connectedCallback(): void {}
    }
    const defined = new Map<string, CustomElementConstructor>()
    const registry = {
      define: (tag: string, ctor: CustomElementConstructor) => void defined.set(tag, ctor),
    }
    const warn = vi.fn()

    installDeprecationWarnings(
      [{ tag: 'nuxy-test-old', reason: 'unused', replacement: 'nuxy-test-fine' }],
      registry,
      warn
    )
    registry.define('nuxy-test-old', Old)
    registry.define('nuxy-test-fine', Fine)

    const old = Object.create(Old.prototype) as Old
    old.connectedCallback()
    old.connectedCallback()
    ;(Object.create(Fine.prototype) as Fine).connectedCallback()

    expect(defined.get('nuxy-test-old')).toBe(Old)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('<nuxy-test-old>')
    expect(connected).toHaveBeenCalledTimes(2)
  })
})
