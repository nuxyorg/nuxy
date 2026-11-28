import { describe, it, expect, vi } from 'vitest'
import {
  computeEscapeBreadcrumb,
  computeKeyHints,
  computeMenuActions,
  flattenShellActions,
  isShellActionClickable,
} from './shell-actions.js'
import type { ShellAction } from './shell.js'

function action(overrides: Partial<ShellAction> = {}): ShellAction {
  return { label: 'Action', handler: () => {}, ...overrides }
}

describe('flattenShellActions', () => {
  it('returns flat actions unchanged when there are no children', () => {
    const up = action({ key: 'ArrowUp', id: 'up' })
    expect(flattenShellActions([up])).toEqual([up])
  })

  it('expands children and inherits activeOn from the parent', () => {
    const activeOn = () => true
    const upHandler = vi.fn()
    const downHandler = vi.fn()
    const flat = flattenShellActions([
      {
        label: 'Navigate',
        hint: '↑↓',
        activeOn,
        children: [
          { key: 'ArrowUp', label: '', handler: upHandler },
          { key: 'ArrowDown', label: '', handler: downHandler },
        ],
      },
    ])
    expect(flat).toHaveLength(2)
    expect(flat[0]?.key).toBe('ArrowUp')
    expect(flat[1]?.key).toBe('ArrowDown')
    expect(flat[0]?.activeOn).toBe(activeOn)
    expect(flat[0]?.handler).toBe(upHandler)
  })

  it('keeps child activeOn when explicitly set', () => {
    const childActiveOn = () => false
    const flat = flattenShellActions([
      {
        label: 'Navigate',
        hint: '↑↓',
        activeOn: () => true,
        children: [
          {
            key: 'ArrowUp',
            label: '',
            activeOn: childActiveOn,
            handler: () => {},
          },
        ],
      },
    ])
    expect(flat[0]?.activeOn).toBe(childActiveOn)
  })
})

describe('computeKeyHints', () => {
  it('includes flat actions with hints', () => {
    const hints = computeKeyHints([action({ key: 'Enter', hint: '↵' })])
    expect(hints).toHaveLength(1)
  })

  it('includes display groups with hints and no key', () => {
    const hints = computeKeyHints([
      {
        label: 'Navigate',
        hint: '↑↓',
        children: [
          { key: 'ArrowUp', label: '', handler: () => {} },
          { key: 'ArrowDown', label: '', handler: () => {} },
        ],
      },
    ])
    expect(hints).toHaveLength(1)
    expect(hints[0]?.label).toBe('Navigate')
  })

  it('filters by activeOn', () => {
    const hints = computeKeyHints([
      action({ hint: '↵', activeOn: () => false }),
      action({ hint: 'Del', activeOn: () => true }),
    ])
    expect(hints).toHaveLength(1)
    expect(hints[0]?.hint).toBe('Del')
  })
})

describe('isShellActionClickable', () => {
  it('returns true for a normal action with handler', () => {
    expect(isShellActionClickable(action({ key: 'Enter', hint: '↵' }))).toBe(true)
  })

  it('returns false when clickable is explicitly false', () => {
    expect(isShellActionClickable(action({ clickable: false, hint: '↵' }))).toBe(false)
  })

  it('returns false for display groups without a parent handler', () => {
    expect(
      isShellActionClickable({
        label: 'Navigate',
        hint: '↑↓',
        children: [{ key: 'ArrowUp', label: '', handler: () => {} }],
      })
    ).toBe(false)
  })
})

describe('computeMenuActions', () => {
  const noop = () => {}

  it('keeps showInMenu actions whose activeOn passes', () => {
    const actions = [
      { id: 'a', label: 'A', showInMenu: true, handler: noop },
      { id: 'b', label: 'B', showInMenu: true, activeOn: () => false, handler: noop },
      { id: 'c', label: 'C', handler: noop },
    ]
    expect(computeMenuActions(actions).map((a) => a.id)).toEqual(['a'])
  })

  it('uses menuActiveOn instead of activeOn for the palette', () => {
    // Key gated on list focus (activeOn false) but the palette acts on the visible selection.
    const actions = [
      {
        id: 'remove',
        label: 'Remove',
        key: 'Delete',
        showInMenu: true,
        activeOn: () => false,
        menuActiveOn: () => true,
        handler: noop,
      },
      {
        id: 'hidden',
        label: 'Hidden',
        showInMenu: true,
        activeOn: () => true,
        menuActiveOn: () => false,
        handler: noop,
      },
    ]
    expect(computeMenuActions(actions).map((a) => a.id)).toEqual(['remove'])
  })
})

describe('computeEscapeBreadcrumb', () => {
  it('is empty with no active Escape action (Esc closes the tool)', () => {
    expect(computeEscapeBreadcrumb([])).toEqual([])
    expect(
      computeEscapeBreadcrumb([
        action({ key: 'Escape', breadcrumb: ['Largest Files'], activeOn: () => false }),
      ])
    ).toEqual([])
  })

  it('returns the breadcrumb of the first active Escape action, the one Esc runs', () => {
    const crumbs = computeEscapeBreadcrumb([
      action({ key: 'Escape', breadcrumb: ['Scanning'], activeOn: () => false }),
      action({ key: 'Enter', breadcrumb: ['Ignored'] }),
      action({ key: 'Escape', breadcrumb: ['Largest Files'], activeOn: () => true }),
      action({ key: 'Escape', breadcrumb: ['Later'] }),
    ])
    expect(crumbs).toEqual(['Largest Files'])
  })

  it('ignores modified Escape bindings and finds Escape inside display groups', () => {
    const crumbs = computeEscapeBreadcrumb([
      action({ key: 'Escape', modifiers: ['shift'], breadcrumb: ['Shifted'] }),
      {
        label: 'Back',
        hint: 'Esc',
        activeOn: () => true,
        children: [action({ key: 'Escape', breadcrumb: ['Detail'] })],
      },
    ])
    expect(crumbs).toEqual(['Detail'])
  })

  it('drops empty labels and warns when an active Escape action has no breadcrumb', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(computeEscapeBreadcrumb([action({ key: 'Escape', id: 'x-back' })])).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('x-back'))
    expect(computeEscapeBreadcrumb([action({ key: 'Escape', breadcrumb: ['', 'A'] })])).toEqual([
      'A',
    ])
    warn.mockRestore()
  })
})
