// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ISLAND_PAGE_HTML } from './page.js'

type Push = (msg: { gen: number; view: unknown }) => void

function loadPage(): { push: Push; calls: unknown[][] } {
  const calls: unknown[][] = []
  let push: Push = () => {}
  ;(window as any).nuxyIsland = {
    onState: (cb: Push) => (push = cb),
    interact: (p: unknown) => calls.push(['interact', p]),
    closed: (g: unknown) => calls.push(['closed', g]),
    ready: () => calls.push(['ready']),
    dismiss: () => calls.push(['dismiss']),
  }
  const body = ISLAND_PAGE_HTML.match(/<body[^>]*>([\s\S]*)<script>/)![1]
  const script = ISLAND_PAGE_HTML.match(/<script>([\s\S]*)<\/script>/)![1]
  document.body.innerHTML = body
  new Function(script)()
  return { push: (msg) => push(msg), calls }
}

const layout = (dotX: number) => ({
  dot: { x: dotX, y: 217, width: 8, height: 8 },
  panelEdge: 203,
  width: 420,
  height: 240,
})
const view = (dotX: number) => ({
  id: 'overview',
  items: [],
  edge: 'bottom',
  theme: {},
  layout: layout(dotX),
})

describe('island page', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('opens even when a re-anchor for the same activity arrives right after', () => {
    const { push, calls } = loadPage()
    expect(calls).toContainEqual(['ready'])
    push({ gen: 1, view: view(-930) }) // before the compositor moved the window
    push({ gen: 2, view: view(0) }) // real window position
    vi.advanceTimersByTime(50)
    const pill = document.getElementById('pill')!
    expect(pill.classList.contains('open')).toBe(true)
  })

  it('first open jumps onto the dot without animating from the top-left corner', () => {
    const { push } = loadPage()
    const pill = document.getElementById('pill')!
    const moves: { left: string; transition: string }[] = []
    Object.defineProperty(pill.style, 'left', {
      configurable: true,
      get: () => pill.style.getPropertyValue('left'),
      set: (v: string) => {
        moves.push({ left: v, transition: pill.style.transition })
        pill.style.setProperty('left', v)
      },
    })
    push({ gen: 1, view: view(100) })
    const first = moves[0]
    expect(first.left).toBe('100px')
    expect(first.transition).toBe('none')
    vi.advanceTimersByTime(50)
    expect(pill.style.transition).toBe('')
    expect(pill.classList.contains('open')).toBe(true)
  })

  it('sits on the dot while closed and reports when the close finished', () => {
    const { push, calls } = loadPage()
    push({ gen: 1, view: view(0) })
    vi.advanceTimersByTime(600)
    push({ gen: 2, view: null })
    vi.advanceTimersByTime(600)
    const pill = document.getElementById('pill')!
    expect(pill.classList.contains('open')).toBe(false)
    expect(pill.style.left).toBe('0px')
    expect(pill.style.top).toBe('217px')
    expect(calls).toContainEqual(['closed', 2])
  })

  it('a click on the transparent area outside the pill dismisses; a click on the pill does not', () => {
    const { push, calls } = loadPage()
    push({ gen: 1, view: view(0) })
    vi.advanceTimersByTime(600)
    document.getElementById('pill')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).not.toContainEqual(['dismiss'])
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toContainEqual(['dismiss'])
  })
})
