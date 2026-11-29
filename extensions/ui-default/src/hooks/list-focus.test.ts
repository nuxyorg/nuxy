import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flattenShellActions } from '@nuxyorg/core'
import {
  OMNIBAR_INDEX,
  bindListFocus,
  clampListFocus,
  listHasFocus,
  listNavKeyAction,
  moveListFocus,
  releaseListFocus,
} from './list-focus.ts'

const controlOmniBar = vi.fn()

beforeEach(() => {
  controlOmniBar.mockClear()
  ;(globalThis as { window?: Window }).window = {
    core: { shell: { controlOmniBar } },
  } as unknown as Window
})

describe('list focus', () => {
  it('-1 means the omnibar has focus and no row is selected', () => {
    expect(OMNIBAR_INDEX).toBe(-1)
    expect(listHasFocus(-1)).toBe(false)
    expect(listHasFocus(0)).toBe(true)
  })

  describe('moveListFocus', () => {
    it('ArrowDown from the omnibar selects the first row and hides the omnibar', () => {
      expect(moveListFocus(-1, 1, 3)).toBe(0)
      expect(controlOmniBar).toHaveBeenCalledWith('hide')
    })

    it('ArrowUp on the first row returns focus to the omnibar', () => {
      expect(moveListFocus(0, -1, 3)).toBe(-1)
      expect(controlOmniBar).toHaveBeenCalledWith('show')
    })

    it('moves within the list without touching the omnibar', () => {
      expect(moveListFocus(0, 1, 3)).toBe(1)
      expect(moveListFocus(2, -1, 3)).toBe(1)
      expect(controlOmniBar).not.toHaveBeenCalled()
    })

    it('stops on the last row, also for a big step', () => {
      expect(moveListFocus(2, 1, 3)).toBe(2)
      expect(moveListFocus(0, 50, 3)).toBe(2)
    })

    it('a big step down from the omnibar lands on the first row', () => {
      expect(moveListFocus(-1, 50, 3)).toBe(0)
    })

    it('ArrowUp in the omnibar is a no-op', () => {
      expect(moveListFocus(-1, -1, 3)).toBe(-1)
      expect(controlOmniBar).not.toHaveBeenCalled()
    })

    it('ArrowDown with an empty list keeps focus in the omnibar', () => {
      expect(moveListFocus(-1, 1, 0)).toBe(-1)
      expect(controlOmniBar).not.toHaveBeenCalled()
    })

    it('steps by a whole row in a grid and leaves the first row to the omnibar', () => {
      expect(moveListFocus(-1, 3, 7)).toBe(0)
      expect(moveListFocus(1, 3, 7)).toBe(4)
      expect(moveListFocus(5, 3, 7)).toBe(6) // past the end: the last cell
      controlOmniBar.mockClear()
      expect(moveListFocus(2, -3, 7)).toBe(-1)
      expect(controlOmniBar).toHaveBeenCalledWith('show')
    })
  })

  describe('clampListFocus', () => {
    it('keeps a valid index', () => {
      expect(clampListFocus(1, 3)).toBe(1)
      expect(clampListFocus(-1, 3)).toBe(-1)
    })

    it('moves to the last row when rows disappear', () => {
      expect(clampListFocus(4, 3)).toBe(2)
      expect(controlOmniBar).not.toHaveBeenCalled()
    })

    it('returns focus to the omnibar when the list becomes empty', () => {
      expect(clampListFocus(0, 0)).toBe(-1)
      expect(controlOmniBar).toHaveBeenCalledWith('show')
    })
  })

  describe('releaseListFocus', () => {
    it('shows the omnibar when the list had focus', () => {
      expect(releaseListFocus(2)).toBe(-1)
      expect(controlOmniBar).toHaveBeenCalledWith('show')
    })

    it('does nothing when the omnibar already has focus', () => {
      expect(releaseListFocus(-1)).toBe(-1)
      expect(controlOmniBar).not.toHaveBeenCalled()
    })
  })

  describe('listNavKeyAction', () => {
    function setup(count = 3) {
      let index = -1
      const action = listNavKeyAction({
        id: 'nav',
        label: 'Navigate',
        getIndex: () => index,
        setIndex: (i) => {
          index = i
        },
        getCount: () => count,
      })
      const fire = (key: string) =>
        flattenShellActions([action])
          .find((a) => a.key === key)
          ?.handler?.()
      return {
        action,
        fire,
        get index() {
          return index
        },
      }
    }

    it('is a vertical paired action with ↑↓ children', () => {
      const { action } = setup()
      expect(action.hint).toBe('↑↓')
      expect(action.children?.map((c) => c.key)).toEqual(['ArrowUp', 'ArrowDown'])
    })

    it('hands focus to the list and back', () => {
      const s = setup()
      s.fire('ArrowDown')
      expect(s.index).toBe(0)
      expect(controlOmniBar).toHaveBeenLastCalledWith('hide')
      s.fire('ArrowDown')
      expect(s.index).toBe(1)
      s.fire('ArrowUp')
      s.fire('ArrowUp')
      expect(s.index).toBe(-1)
      expect(controlOmniBar).toHaveBeenLastCalledWith('show')
    })

    it('does not set the index when it does not change', () => {
      let calls = 0
      const action = listNavKeyAction({
        label: 'Navigate',
        getIndex: () => -1,
        setIndex: () => {
          calls++
        },
        getCount: () => 3,
      })
      flattenShellActions([action])
        .find((a) => a.key === 'ArrowUp')
        ?.handler?.()
      expect(calls).toBe(0)
    })
  })

  describe('bindListFocus', () => {
    function store(initial: number) {
      let state = { index: initial }
      const listeners = new Set<() => void>()
      return {
        getState: () => state,
        set(index: number) {
          state = { index }
          listeners.forEach((l) => l())
        },
        subscribe(l: () => void) {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      }
    }

    it('follows every index change across the omnibar boundary', () => {
      const s = store(-1)
      const off = bindListFocus(s, (st) => st.index)
      s.set(0)
      expect(controlOmniBar).toHaveBeenLastCalledWith('hide')
      s.set(3)
      expect(controlOmniBar).toHaveBeenCalledTimes(1)
      s.set(-1)
      expect(controlOmniBar).toHaveBeenLastCalledWith('show')
      off()
      s.set(0)
      expect(controlOmniBar).toHaveBeenCalledTimes(2)
    })
  })
})
