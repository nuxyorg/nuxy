import { describe, it, expect } from 'vitest'
import type { QueryAttachment } from '@nuxyorg/core'
import { renderAttachmentChips } from '../attachment-chips.ts'

const att = (sha1: string): QueryAttachment => ({
  kind: 'image',
  path: `/c/${sha1}.png`,
  mime: 'image/png',
  width: 800,
  height: 600,
  size: 1,
  sha1,
})

/** Flattens a Lit template (strings + nested values) into one string. */
function flatten(value: unknown): string {
  if (Array.isArray(value)) return value.map(flatten).join('')
  if (value && typeof value === 'object' && 'strings' in value) {
    const t = value as { strings: readonly string[]; values: unknown[] }
    return t.strings.map((s, i) => s + (i < t.values.length ? flatten(t.values[i]) : '')).join('')
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : ''
}

describe('renderAttachmentChips', () => {
  it('renders nothing without attachments', () => {
    expect(flatten(renderAttachmentChips([], false))).toBe('')
  })

  it('renders one chip per attachment with a 24px thumbnail and dimensions', () => {
    const out = flatten(renderAttachmentChips([att('a'), att('b')], false))
    expect(out.match(/nuxy-shell-omni-bar__chip"/g)).toHaveLength(2)
    expect(out).toContain('nuxy-ext://attachments/a.png')
    expect(out).toContain('nuxy-ext://attachments/b.png')
    expect(out).toContain('800×600')
    expect(out).toContain('width="24"')
  })

  it('marks only the last chip as selected', () => {
    const out = flatten(renderAttachmentChips([att('a'), att('b')], true))
    expect(out.split('data-selected=true')).toHaveLength(2)
    expect(out.indexOf('data-selected=true')).toBeGreaterThan(out.indexOf('attachments/a.png'))
  })
})
