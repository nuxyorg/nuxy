import { describe, it, expect, vi } from 'vitest'
import { DetailPanel } from '../detail-panel.ts'

function makeStore<S extends object>(initial: S) {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    setState: (patch: Partial<S>) => {
      state = { ...state, ...patch }
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
}

describe('DetailPanel.follow', () => {
  it('drops the focus and scrolls to the top when the followed key changes', () => {
    const store = makeStore({ selectedIndex: 0, detailFocused: false })
    const refresh = vi.fn()
    const panel = new DetailPanel({
      isFocused: () => store.getState().detailFocused,
      setFocused: (detailFocused) => store.setState({ detailFocused }),
      refresh,
    })
    const el = { scrollHeight: 900, clientHeight: 200, scrollTop: 0 } as unknown as HTMLElement
    panel.setEl(el)
    const off = panel.follow(store, (s) => s.selectedIndex)
    panel.focus()
    el.scrollTop = 300
    store.setState({ detailFocused: true }) // unrelated change keeps the focus
    expect(store.getState().detailFocused).toBe(true)
    store.setState({ selectedIndex: 1 })
    expect(store.getState().detailFocused).toBe(false)
    expect(el.scrollTop).toBe(0)
    off()
    panel.focus()
    store.setState({ selectedIndex: 2 })
    expect(store.getState().detailFocused).toBe(true)
  })
})
