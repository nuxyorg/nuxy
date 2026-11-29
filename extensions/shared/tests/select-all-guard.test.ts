import { describe, it, expect, vi } from 'vitest'
import { shouldBlockSelectAll } from '../select-all-guard'

function ev(opts: { key?: string; ctrl?: boolean; meta?: boolean; path?: unknown[] }) {
  return {
    key: opts.key ?? 'a',
    ctrlKey: !!opts.ctrl,
    metaKey: !!opts.meta,
    altKey: false,
    composedPath: vi.fn(() => opts.path ?? []),
  } as unknown as KeyboardEvent
}

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra })

describe('shouldBlockSelectAll', () => {
  it('blocks Ctrl+A on non-editable content', () => {
    expect(shouldBlockSelectAll(ev({ ctrl: true, path: [el('DIV')] }))).toBe(true)
  })
  it('blocks Cmd+A and uppercase A', () => {
    expect(shouldBlockSelectAll(ev({ meta: true, key: 'A', path: [el('SPAN')] }))).toBe(true)
  })
  it('allows Ctrl+A inside input / textarea / contenteditable', () => {
    expect(shouldBlockSelectAll(ev({ ctrl: true, path: [el('INPUT', { type: 'text' })] }))).toBe(
      false
    )
    expect(shouldBlockSelectAll(ev({ ctrl: true, path: [el('TEXTAREA')] }))).toBe(false)
    expect(
      shouldBlockSelectAll(ev({ ctrl: true, path: [el('DIV', { isContentEditable: true })] }))
    ).toBe(false)
  })
  it('blocks for non-text inputs like checkbox', () => {
    expect(
      shouldBlockSelectAll(ev({ ctrl: true, path: [el('INPUT', { type: 'checkbox' })] }))
    ).toBe(true)
  })
  it('ignores plain a and other combos', () => {
    expect(shouldBlockSelectAll(ev({ path: [el('DIV')] }))).toBe(false)
    expect(shouldBlockSelectAll(ev({ ctrl: true, key: 'c', path: [el('DIV')] }))).toBe(false)
  })
})
