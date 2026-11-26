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
  // happy-dom's rAF runs on real time; drive frames from the (fake) timers.
  window.requestAnimationFrame = ((fn: FrameRequestCallback) =>
    setTimeout(() => fn(Date.now()), 16)) as unknown as typeof window.requestAnimationFrame
  window.cancelAnimationFrame = ((id: number) =>
    clearTimeout(id)) as typeof window.cancelAnimationFrame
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

  const unplaced = (dotX: number) => ({ ...view(dotX), layout: { ...layout(dotX), placed: false } })
  const placed = (dotX: number) => ({ ...view(dotX), layout: { ...layout(dotX), placed: true } })

  it('stays hidden until the compositor has placed the window, then opens from the dot', () => {
    const { push } = loadPage()
    const pill = document.getElementById('pill')!
    push({ gen: 1, view: unplaced(-930) }) // window still where mutter first put it
    vi.advanceTimersByTime(100)
    expect(pill.classList.contains('hidden')).toBe(true)
    expect(pill.classList.contains('open')).toBe(false)
    push({ gen: 2, view: placed(206) })
    expect(pill.classList.contains('hidden')).toBe(false)
    expect(pill.style.left).toBe('206px')
    expect(pill.style.transition).toBe('')
    vi.advanceTimersByTime(50)
    expect(pill.classList.contains('open')).toBe(true)
  })

  it('opens anyway when no placement report arrives', () => {
    const { push } = loadPage()
    const pill = document.getElementById('pill')!
    push({ gen: 1, view: unplaced(206) })
    vi.advanceTimersByTime(400)
    expect(pill.classList.contains('hidden')).toBe(false)
    expect(pill.classList.contains('open')).toBe(true)
  })

  it('an unplaced layout does not hide an island that is already open', () => {
    const { push } = loadPage()
    const pill = document.getElementById('pill')!
    push({ gen: 1, view: placed(206) })
    vi.advanceTimersByTime(600)
    push({ gen: 2, view: { ...unplaced(206), id: 'other', title: 'x' } })
    vi.advanceTimersByTime(300)
    expect(pill.classList.contains('hidden')).toBe(false)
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

describe('island page — live line', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const words = [
    { text: 'Hello', start: 0, end: 1000 },
    { text: 'world', start: 1000, end: 2000 },
  ]
  const liveView = (extra: Record<string, unknown> = {}) => ({
    id: 'live:ext.a',
    live: true,
    text: 'Hello world',
    words,
    clock: { elapsed: 0, at: Date.now(), rate: 1 },
    actions: [],
    edge: 'bottom',
    theme: {},
    layout: layout(0),
    ...extra,
  })
  const fills = () =>
    [...document.querySelectorAll('#content .w')].map((el) =>
      (el as HTMLElement).style.getPropertyValue('--p')
    )

  it('renders one span per word and fills them along the clock', () => {
    const { push } = loadPage()
    vi.setSystemTime(10_000)
    push({ gen: 1, view: liveView() })
    expect([...document.querySelectorAll('#content .w')].map((e) => e.textContent)).toEqual([
      'Hello',
      'world',
    ])
    vi.advanceTimersByTime(500)
    expect(parseFloat(fills()[0])).toBeGreaterThan(45)
    expect(parseFloat(fills()[0])).toBeLessThanOrEqual(50)
    expect(fills()[1]).toBe('0.0%')
    vi.advanceTimersByTime(1000)
    expect(fills()[0]).toBe('100.0%')
    expect(parseFloat(fills()[1])).toBeGreaterThan(45)
  })

  it('a paused clock freezes the fill', () => {
    const { push } = loadPage()
    vi.setSystemTime(10_000)
    push({ gen: 1, view: liveView({ clock: { elapsed: 1500, at: Date.now(), rate: 0 } }) })
    vi.advanceTimersByTime(800)
    expect(fills()).toEqual(['100.0%', '50.0%'])
  })

  it('without words the whole line is drawn highlighted', () => {
    const { push } = loadPage()
    push({ gen: 1, view: liveView({ words: undefined, clock: undefined, text: 'Instrumental' }) })
    vi.advanceTimersByTime(50)
    expect([...document.querySelectorAll('#content .w')].map((e) => e.textContent)).toEqual([
      'Instrumental',
    ])
    expect(fills()).toEqual(['100.0%'])
  })

  it('a clock resync for the same line keeps the line element (no re-animation)', () => {
    const { push } = loadPage()
    vi.setSystemTime(10_000)
    push({ gen: 1, view: liveView() })
    vi.advanceTimersByTime(300)
    const before = document.querySelector('#content .lyric')
    push({ gen: 2, view: liveView({ clock: { elapsed: 1500, at: Date.now(), rate: 1 } }) })
    vi.advanceTimersByTime(20)
    expect(document.querySelector('#content .lyric')).toBe(before)
    expect(fills()[0]).toBe('100.0%')
  })

  it('a new line replaces the words in place without closing the pill', () => {
    const { push, calls } = loadPage()
    push({ gen: 1, view: liveView() })
    vi.advanceTimersByTime(600)
    push({
      gen: 2,
      view: liveView({ text: 'Next line', words: [{ text: 'Next', start: 0, end: 1 }] }),
    })
    vi.advanceTimersByTime(20)
    expect(document.getElementById('pill')!.classList.contains('open')).toBe(true)
    expect(document.querySelector('#content .lyric')!.textContent).toContain('Next')
    expect(calls.filter((c) => c[0] === 'closed')).toEqual([])
  })

  it('a line click and action buttons report to the main process', () => {
    const { push, calls } = loadPage()
    push({
      gen: 1,
      view: liveView({
        actions: [
          { id: 'toggle', label: 'Pause', icon: 'data:image/svg+xml;utf8,x' },
          { id: 'next', label: 'Next' },
        ],
      }),
    })
    vi.advanceTimersByTime(600)
    const buttons = [...document.querySelectorAll('#content .ctl button')] as HTMLElement[]
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Pause', 'Next'])
    expect(buttons[1].textContent).toBe('Next')
    buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    document.getElementById('pill')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toContainEqual(['interact', { id: 'live:ext.a', action: 'toggle' }])
    expect(calls).toContainEqual(['interact', { id: 'live:ext.a' }])
    expect(calls).not.toContainEqual(['dismiss'])
  })

  it('switching to another activity stops the live line', () => {
    const { push } = loadPage()
    push({ gen: 1, view: liveView() })
    vi.advanceTimersByTime(600)
    push({ gen: 2, view: { ...view(0), id: 'overview' } })
    vi.advanceTimersByTime(600)
    expect(document.querySelector('#content .lyric')).toBeNull()
    expect(document.getElementById('content')!.classList.contains('live')).toBe(false)
  })
})

describe('island page — long line paging', () => {
  const WORD = 40
  const originals: Array<[string, PropertyDescriptor | undefined]> = []

  /** Fake layout: each .w is 40px wide in a row; the visible box is `box` px. */
  function fakeLayout(box: number): void {
    const proto = HTMLElement.prototype as any
    for (const key of ['offsetLeft', 'offsetWidth']) {
      originals.push([key, Object.getOwnPropertyDescriptor(proto, key)])
    }
    Object.defineProperty(proto, 'offsetLeft', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('w')) return 0
        return [...this.parentElement!.querySelectorAll('.w')].indexOf(this) * WORD
      },
    })
    Object.defineProperty(proto, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('w')) return WORD
        if (this.classList.contains('track')) return this.querySelectorAll('.w').length * WORD
        if (this.classList.contains('lyric')) return box
        return 0
      },
    })
  }

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    const proto = HTMLElement.prototype as any
    for (const [key, desc] of originals.splice(0)) {
      if (desc) Object.defineProperty(proto, key, desc)
      else delete proto[key]
    }
  })

  // 10 words of 500 ms each; the box shows 4 of them.
  const words = Array.from({ length: 10 }, (_, i) => ({
    text: `w${i + 1}`,
    start: i * 500,
    end: (i + 1) * 500,
  }))
  const liveView = (clock: Record<string, number>) => ({
    id: 'live:ext.a',
    live: true,
    text: words.map((w) => w.text).join(' '),
    words,
    clock,
    actions: [],
    edge: 'bottom',
    theme: {},
    layout: layout(0),
  })
  const shift = () => {
    const m = /translateX\((-?\d+)px\)/.exec(
      (document.querySelector('#content .track') as HTMLElement).style.transform
    )
    return m ? -Number(m[1]) : 0
  }

  it('slides half a window at a time: 1-4, 3-6, 5-8, 7-10', () => {
    fakeLayout(4 * WORD)
    const { push } = loadPage()
    vi.setSystemTime(10_000)
    push({ gen: 1, view: liveView({ elapsed: 0, at: Date.now(), rate: 1 }) })
    vi.advanceTimersByTime(1000) // word 3
    expect(shift()).toBe(0)
    vi.advanceTimersByTime(1000) // word 5 starts: 3-4-5-6
    expect(shift()).toBe(80)
    vi.advanceTimersByTime(1000) // word 7 starts: 5-6-7-8
    expect(shift()).toBe(160)
    vi.advanceTimersByTime(1000) // word 9 starts: 7-8-9-10
    expect(shift()).toBe(240)
    vi.advanceTimersByTime(3000) // past the end: never beyond the last page
    expect(shift()).toBe(240)
  })

  it('moves gradually while the last visible word is sung (no jump)', () => {
    fakeLayout(4 * WORD)
    const { push } = loadPage()
    vi.setSystemTime(10_000)
    push({ gen: 1, view: liveView({ elapsed: 0, at: Date.now(), rate: 1 }) })
    vi.advanceTimersByTime(1700) // middle of word 4
    expect(shift()).toBeGreaterThan(0)
    expect(shift()).toBeLessThan(80)
  })

  it('a paused clock holds the slide where it is', () => {
    fakeLayout(4 * WORD)
    const { push } = loadPage()
    push({ gen: 1, view: liveView({ elapsed: 1700, at: Date.now(), rate: 0 }) })
    vi.advanceTimersByTime(50)
    const held = shift()
    expect(held).toBeGreaterThan(0)
    vi.advanceTimersByTime(2000)
    expect(shift()).toBe(held)
  })

  it('a line that fits is never moved', () => {
    fakeLayout(20 * WORD)
    const { push } = loadPage()
    push({ gen: 1, view: liveView({ elapsed: 0, at: Date.now(), rate: 1 }) })
    vi.advanceTimersByTime(6000)
    expect((document.querySelector('#content .track') as HTMLElement).style.transform).toBe('')
  })
})

describe('island page — media card', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const artwork = 'data:image/png;base64,iVBORw0KGgo='
  const card = (extra: Record<string, unknown> = {}) => ({
    id: 'live:ext.a',
    live: true,
    text: 'all that from the start',
    words: [
      { text: 'all', start: 0, end: 100 },
      { text: 'that', start: 100, end: 200 },
    ],
    clock: { elapsed: 0, at: Date.now(), rate: 1 },
    title: 'Leave Me Alone',
    subtitle: 'Some Band',
    artwork,
    actions: [
      { id: 'previous', label: 'Previous' },
      { id: 'playPause', label: 'Pause' },
      { id: 'next', label: 'Next' },
    ],
    edge: 'bottom',
    theme: {},
    layout: layout(0),
    ...extra,
  })

  it('shows artwork, title, subtitle and buttons above the lyric line', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card() })
    vi.advanceTimersByTime(600)
    const content = document.getElementById('content')!
    expect(content.classList.contains('card')).toBe(true)
    expect(document.getElementById('pill')!.classList.contains('card')).toBe(true)
    const art = content.querySelector('.head .art') as HTMLElement
    expect(art.style.backgroundImage).toContain(artwork)
    expect(content.querySelector('.head .t')!.textContent).toBe('Leave Me Alone')
    expect(content.querySelector('.head .s')!.textContent).toBe('Some Band')
    expect(content.querySelectorAll('.head .ctl button')).toHaveLength(3)
    // The lyric row comes after the header.
    const lyric = content.querySelector('.lyric')!
    expect(content.querySelector('.head')!.compareDocumentPosition(lyric)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(lyric.classList.contains('empty')).toBe(false)
  })

  it('hides the lyric row when there is no line', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ text: '', words: undefined }) })
    vi.advanceTimersByTime(600)
    expect(document.querySelector('#content .lyric')!.classList.contains('empty')).toBe(true)
  })

  it('without artwork the art tile stays as a placeholder', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ artwork: undefined }) })
    vi.advanceTimersByTime(600)
    const art = document.querySelector('#content .head .art') as HTMLElement
    expect(art.style.backgroundImage).toBe('')
  })

  it('a new line rolls in from below while the old one leaves upwards', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card() })
    vi.advanceTimersByTime(600)
    const old = document.querySelector('#content .track')!
    push({
      gen: 2,
      view: card({ text: 'next line', words: [{ text: 'next', start: 300, end: 400 }] }),
    })
    vi.advanceTimersByTime(20)
    const tracks = [...document.querySelectorAll('#content .lyric .track')]
    expect(tracks).toHaveLength(2)
    expect(old.classList.contains('out')).toBe(true)
    expect(tracks[1]!.classList.contains('in')).toBe(true)
    vi.advanceTimersByTime(400)
    expect(old.isConnected).toBe(false)
    expect(document.querySelectorAll('#content .lyric .track')).toHaveLength(1)
  })

  it('when the line ends with nothing after it, it leaves upwards before the row folds', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card() })
    vi.advanceTimersByTime(600)
    push({ gen: 2, view: card({ text: '', words: undefined }) })
    vi.advanceTimersByTime(20)
    const lyric = document.querySelector('#content .lyric')!
    expect(lyric.classList.contains('empty')).toBe(false)
    expect(lyric.querySelector('.track.out')).not.toBeNull()
    vi.advanceTimersByTime(400)
    expect(lyric.classList.contains('empty')).toBe(true)
  })

  it('shows page dots for several players and turns the wheel into one step at a time', () => {
    const { push, calls } = loadPage()
    push({ gen: 1, view: card({ pager: { index: 1, count: 3 } }) })
    vi.advanceTimersByTime(600)
    const dots = [...document.querySelectorAll('#content .pager i')]
    expect(dots).toHaveLength(3)
    expect(dots.map((d) => d.classList.contains('on'))).toEqual([false, true, false])
    const pill = document.getElementById('pill')!
    const wheel = (deltaY: number) =>
      pill.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
    wheel(20) // below the threshold
    wheel(30) // crosses it: one step down
    wheel(120) // ignored during the cooldown
    vi.advanceTimersByTime(400)
    wheel(-100) // one step up
    const steps = calls.filter((c) => c[0] === 'interact').map((c) => c[1])
    expect(steps).toEqual([
      { id: 'live:ext.a', scroll: 1 },
      { id: 'live:ext.a', scroll: -1 },
    ])
  })

  it('dots stay hidden until the wheel switches, then fade out again', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ pager: { index: 0, count: 2 } }) })
    vi.advanceTimersByTime(600)
    const shown = () => document.querySelector('#content .pager')!.classList.contains('show')
    expect(shown()).toBe(false)
    const pill = document.getElementById('pill')!
    pill.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))
    expect(shown()).toBe(true)
    // The next player's card arrives: its dots are shown too.
    vi.advanceTimersByTime(100)
    push({ gen: 2, view: card({ title: 'Other', pager: { index: 1, count: 2 } }) })
    vi.advanceTimersByTime(20)
    expect(shown()).toBe(true)
    vi.advanceTimersByTime(1600)
    expect(shown()).toBe(false)
  })

  it('a pager change that did not come from the wheel does not show the dots', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ pager: { index: 0, count: 2 } }) })
    vi.advanceTimersByTime(600)
    push({ gen: 2, view: card({ title: 'Other', pager: { index: 1, count: 2 } }) })
    vi.advanceTimersByTime(20)
    expect(document.querySelector('#content .pager')!.classList.contains('show')).toBe(false)
  })

  it('draws the pager as short lines under the cover, the active one in the accent', () => {
    const css = ISLAND_PAGE_HTML.match(/<style>([\s\S]*)<\/style>/)![1]!
    const pager = /\.card \.pager \{([^}]*)\}/.exec(css)![1]!
    expect(pager).toMatch(/top:\s*100%/)
    expect(pager).toMatch(/flex-direction:\s*row/)
    const line = /\.card \.pager i \{([^}]*)\}/.exec(css)![1]!
    expect(line).toMatch(/height:\s*2px/)
    const on = /\.card \.pager i\.on \{([^}]*)\}/.exec(css)![1]!
    expect(on).toContain('var(--isl-dot)')
  })

  it('no dots for a single item', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ pager: { index: 0, count: 1 } }) })
    vi.advanceTimersByTime(600)
    expect(document.querySelector('#content .pager')).toBeNull()
  })

  it('a plain live line (no title) does not use the card', () => {
    const { push } = loadPage()
    push({ gen: 1, view: card({ title: undefined, subtitle: undefined, artwork: undefined }) })
    vi.advanceTimersByTime(600)
    expect(document.getElementById('content')!.classList.contains('card')).toBe(false)
    expect(document.getElementById('pill')!.classList.contains('card')).toBe(false)
    expect(document.querySelector('#content .head')).toBeNull()
  })
})

describe('island page — hover', () => {
  it('uses the shell hover (highlight bg + border) for every clickable', () => {
    const css = ISLAND_PAGE_HTML.match(/<style>([\s\S]*)<\/style>/)![1]!
    const hovers = css.match(/[^}]*:hover\s*{[^}]*}/g) ?? []
    expect(hovers.length).toBeGreaterThanOrEqual(3)
    for (const rule of hovers) {
      expect(rule).toContain('var(--isl-hover-bg)')
      expect(rule).toContain('var(--isl-hover-border)')
    }
    expect(css).toMatch(/--isl-hover-bg:\s*var\(--highlight-bg, var\(--syntax-comment/)
    expect(css).toMatch(/--isl-hover-border:\s*var\(--highlight-border/)
  })
})

describe('island page — motion tokens', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.documentElement.removeAttribute('data-animations')
  })

  it('uses a non-overshooting open ease and motion-token durations', () => {
    const css = ISLAND_PAGE_HTML.match(/<style>([\s\S]*)<\/style>/)![1]!
    expect(css).not.toMatch(/1\.12/)
    expect(css).toMatch(/--isl-open:\s*var\(--motion-ease-out\)/)
    expect(css).toMatch(/--motion-duration-moderate:\s*200ms/)
    expect(css).toMatch(/--motion-ease-out:\s*cubic-bezier\(0\.16,\s*1,\s*0\.3,\s*1\)/)
    expect(css).toMatch(/left var\(--motion-duration-moderate\) var\(--isl-open\)/)
  })

  it('sets data-animations from view.animations ∩ OS prefers-reduced-motion', () => {
    const { push } = loadPage()
    push({ gen: 1, view: { ...view(0), animations: 'reduced' } })
    expect(document.documentElement.getAttribute('data-animations')).toBe('reduced')
    push({ gen: 2, view: { ...view(0), animations: 'off' } })
    expect(document.documentElement.getAttribute('data-animations')).toBe('off')
    push({ gen: 3, view: { ...view(0), animations: 'full' } })
    expect(document.documentElement.getAttribute('data-animations')).toBe('full')
  })

  it('maps OS prefers-reduced-motion to reduced when config is full', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', matchMedia)
    const { push } = loadPage()
    push({ gen: 1, view: { ...view(0), animations: 'full' } })
    expect(document.documentElement.getAttribute('data-animations')).toBe('reduced')
    vi.unstubAllGlobals()
  })
})
