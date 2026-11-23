import { describe, it, expect, vi } from 'vitest'
import { dualAxisKeyAction, pairedKeyAction } from './paired-key-action.ts'

describe('pairedKeyAction', () => {
  it('creates a non-clickable display group with vertical arrow hint by default', () => {
    const group = pairedKeyAction({
      label: 'Navigate',
      negative: vi.fn(),
      positive: vi.fn(),
    })
    expect(group.hint).toBe('↑↓')
    expect(group.handler).toBeUndefined()
    expect(group.children).toHaveLength(2)
    expect(group.children![0]?.key).toBe('ArrowUp')
    expect(group.children![1]?.key).toBe('ArrowDown')
  })

  it('creates a horizontal pair with modifier hint chips', () => {
    const group = pairedKeyAction({
      label: 'Move',
      axis: 'horizontal',
      modifiers: ['shift'],
      negative: vi.fn(),
      positive: vi.fn(),
    })
    expect(group.hint).toEqual(['⇧', '←→'])
    expect(group.children![0]?.modifiers).toEqual(['shift'])
    expect(group.children![0]?.key).toBe('ArrowLeft')
    expect(group.children![1]?.key).toBe('ArrowRight')
  })

  it('passes through custom hint and activeOn', () => {
    const activeOn = () => true
    const group = pairedKeyAction({
      label: 'Reorder',
      hint: ['⇧', '↑↓'],
      activeOn,
      allowRepeat: true,
      id: 'reorder',
      negative: vi.fn(),
      positive: vi.fn(),
    })
    expect(group.hint).toEqual(['⇧', '↑↓'])
    expect(group.activeOn).toBe(activeOn)
    expect(group.children![0]?.allowRepeat).toBe(true)
    expect(group.children![0]?.id).toBe('reorder-neg')
  })

  it('repeats while an arrow is held, unless allowRepeat is false', () => {
    const noop = () => {}
    const group = pairedKeyAction({ label: 'Navigate', negative: noop, positive: noop })
    expect(group.children!.map((c) => c.allowRepeat)).toEqual([true, true])
    const once = pairedKeyAction({
      label: 'Step',
      allowRepeat: false,
      negative: noop,
      positive: noop,
    })
    expect(once.children!.map((c) => c.allowRepeat)).toEqual([false, false])
    const dual = dualAxisKeyAction({
      label: 'Move',
      up: noop,
      down: noop,
      left: noop,
      right: noop,
    })
    expect(dual.children!.every((c) => c.allowRepeat === true)).toBe(true)
  })

  it('omits footer hint when showInMenu is true without an explicit hint', () => {
    const group = pairedKeyAction({
      label: 'Navigate',
      showInMenu: true,
      section: 'actions',
      negative: vi.fn(),
      positive: vi.fn(),
    })
    expect(group.hint).toBeUndefined()
    expect(group.showInMenu).toBe(true)
  })
})
