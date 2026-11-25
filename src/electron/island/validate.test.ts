import { describe, it, expect } from 'vitest'
import {
  validateIslandOptions,
  validateIslandStatus,
  validateIslandLive,
  parseIslandInteract,
  parseIslandSocketCommand,
} from './validate.js'

describe('validateIslandOptions', () => {
  it('rejects non-objects and missing titles', () => {
    expect(validateIslandOptions(null)).toMatch(/ISLAND_SHOW/)
    expect(validateIslandOptions({})).toMatch(/title/)
    expect(validateIslandOptions({ title: '   ' })).toMatch(/title/)
  })

  it('applies defaults', () => {
    expect(validateIslandOptions({ title: 'Tea' })).toEqual({
      title: 'Tea',
      body: undefined,
      icon: undefined,
      tag: undefined,
      priority: 'normal',
      duration: 6000,
      actions: [],
      openTool: true,
    })
  })

  it('accepts a freedesktop sound name and rejects anything else', () => {
    expect(validateIslandOptions({ title: 'Tea', sound: 'alarm-clock-elapsed' })).toMatchObject({
      sound: 'alarm-clock-elapsed',
    })
    expect(validateIslandOptions({ title: 'Tea', sound: '../x' })).toMatch(/sound/)
    expect(validateIslandOptions({ title: 'Tea', sound: 1 })).toMatch(/sound/)
  })

  it('clamps duration and truncates text', () => {
    const r = validateIslandOptions({ title: 'x'.repeat(500), duration: 10 }) as any
    expect(r.title).toHaveLength(120)
    expect(r.duration).toBe(1500)
    expect((validateIslandOptions({ title: 'a', duration: 1e9 }) as any).duration).toBe(60_000)
  })

  it('validates priority, actions and openTool', () => {
    expect(validateIslandOptions({ title: 'a', priority: 'mega' })).toMatch(/priority/)
    expect(validateIslandOptions({ title: 'a', actions: [{ id: 'bad id', label: 'x' }] })).toMatch(
      /action/
    )
    expect(
      validateIslandOptions({
        title: 'a',
        actions: [
          { id: 'a', label: '1' },
          { id: 'b', label: '2' },
          { id: 'c', label: '3' },
        ],
      })
    ).toMatch(/at most 2/)
    expect(validateIslandOptions({ title: 'a', openTool: 3 })).toMatch(/openTool/)
    expect(
      validateIslandOptions({ title: 'a', openTool: 'reminder/1', priority: 'urgent' })
    ).toMatchObject({ openTool: 'reminder/1', priority: 'urgent' })
  })
})

describe('validateIslandStatus', () => {
  it('accepts null (clear) and validates fields', () => {
    expect(validateIslandStatus(null)).toBeNull()
    expect(validateIslandStatus({})).toMatch(/title/)
    expect(validateIslandStatus({ title: 'a', endsAt: 'soon' })).toMatch(/endsAt/)
    expect(validateIslandStatus({ title: 'Tea', endsAt: 5, icon: 'alarm' })).toEqual({
      title: 'Tea',
      body: undefined,
      icon: 'alarm',
      endsAt: 5,
      openTool: true,
    })
  })
})

describe('validateIslandLive', () => {
  const words = [
    { text: 'Hello', start: 0, end: 400 },
    { text: 'world', start: 400, end: 900 },
  ]
  const clock = { elapsed: 120, at: 1_700_000_000_000, rate: 1 }

  it('null / undefined clears', () => {
    expect(validateIslandLive(null)).toBeNull()
    expect(validateIslandLive(undefined)).toBeNull()
  })

  it('needs a non-empty single-line text', () => {
    expect(validateIslandLive('x')).toMatch(/ISLAND_SET_LIVE/)
    expect(validateIslandLive({})).toMatch(/text/)
    expect(validateIslandLive({ text: '  ' })).toMatch(/text/)
    expect(validateIslandLive({ text: 'a\nb' })).toMatchObject({ text: 'a b' })
  })

  it('applies defaults (no words, no clock, click only reported)', () => {
    expect(validateIslandLive({ text: ' Hi ' })).toEqual({
      text: 'Hi',
      actions: [],
      openTool: false,
    })
  })

  it('keeps words and the clock', () => {
    expect(validateIslandLive({ text: 'Hello world', words, clock, icon: 'music' })).toEqual({
      text: 'Hello world',
      words,
      clock,
      icon: 'music',
      actions: [],
      openTool: false,
    })
  })

  it('rejects malformed words', () => {
    expect(validateIslandLive({ text: 'a', words: 'x' })).toMatch(/words/)
    expect(validateIslandLive({ text: 'a', words: [{ text: 'a', start: 'x', end: 1 }] })).toMatch(
      /words/
    )
    expect(validateIslandLive({ text: 'a', words: [{ text: 'a', start: 5, end: 1 }] })).toMatch(
      /words/
    )
    expect(validateIslandLive({ text: 'a', words: [{ text: '', start: 0, end: 1 }] })).toMatch(
      /words/
    )
    const many = Array.from({ length: 65 }, (_, i) => ({ text: 'w', start: i, end: i + 1 }))
    expect(validateIslandLive({ text: 'a', words: many })).toMatch(/64/)
  })

  it('rejects a malformed clock and clamps the rate', () => {
    expect(validateIslandLive({ text: 'a', clock: { elapsed: 0, at: NaN, rate: 1 } })).toMatch(
      /clock/
    )
    expect(validateIslandLive({ text: 'a', clock: { elapsed: 0, at: 1, rate: 9 } })).toMatchObject({
      clock: { elapsed: 0, at: 1, rate: 4 },
    })
    expect(validateIslandLive({ text: 'a', clock: { elapsed: 0, at: 1, rate: -1 } })).toMatchObject(
      { clock: { rate: 0 } }
    )
  })

  it('accepts up to 3 actions with optional icons', () => {
    const actions = [
      { id: 'prev', label: 'Previous', icon: 'skip-back' },
      { id: 'toggle', label: 'Pause' },
      { id: 'next', label: 'Next', icon: 'skip-forward' },
    ]
    expect(validateIslandLive({ text: 'a', actions })).toMatchObject({ actions })
    expect(validateIslandLive({ text: 'a', actions: [...actions, actions[0]] })).toMatch(/3/)
    expect(validateIslandLive({ text: 'a', actions: [{ id: 'bad id', label: 'x' }] })).toMatch(
      /action/
    )
    expect(validateIslandLive({ text: 'a', actions: [{ id: 'x', label: 'x', icon: 3 }] })).toMatch(
      /icon/
    )
  })

  it('keeps a media-card header; text may then be empty', () => {
    const artwork = 'data:image/png;base64,iVBORw0KGgo='
    expect(
      validateIslandLive({ text: '', title: ' Song ', subtitle: 'Band', artwork })
    ).toMatchObject({ text: '', title: 'Song', subtitle: 'Band', artwork })
    expect(validateIslandLive({ text: '' })).toMatch(/text/)
    expect(validateIslandLive({ text: 'a', title: 3 })).toMatch(/title/)
    expect(validateIslandLive({ text: 'a', subtitle: 3 })).toMatch(/subtitle/)
  })

  it('accepts only a small base64 png/jpeg data URL as artwork', () => {
    expect(validateIslandLive({ text: 'a', artwork: 'file:///x.png' })).toMatch(/artwork/)
    expect(validateIslandLive({ text: 'a', artwork: 'data:image/svg+xml;base64,AAAA' })).toMatch(
      /artwork/
    )
    expect(
      validateIslandLive({ text: 'a', artwork: 'data:image/png;base64,AA");background:url(x' })
    ).toMatch(/artwork/)
    const big = 'data:image/png;base64,' + 'A'.repeat(70_000)
    expect(validateIslandLive({ text: 'a', artwork: big })).toMatch(/artwork/)
  })

  it('keeps a valid pager and rejects a broken one', () => {
    expect(validateIslandLive({ text: 'a', pager: { index: 1, count: 3 } })).toMatchObject({
      pager: { index: 1, count: 3 },
    })
    expect(validateIslandLive({ text: 'a', pager: { index: 3, count: 3 } })).toMatch(/pager/)
    expect(validateIslandLive({ text: 'a', pager: { index: 0, count: 10 } })).toMatch(/pager/)
    expect(validateIslandLive({ text: 'a', pager: { index: 0.5, count: 2 } })).toMatch(/pager/)
    expect(validateIslandLive({ text: 'a', pager: 'x' })).toMatch(/pager/)
  })

  it('keeps an explicit openTool', () => {
    expect(validateIslandLive({ text: 'a', openTool: true })).toMatchObject({ openTool: true })
    expect(validateIslandLive({ text: 'a', openTool: 3 })).toMatch(/openTool/)
  })
})

describe('parseIslandSocketCommand', () => {
  const anchor = {
    x: 100,
    y: 1050,
    width: 8,
    height: 8,
    edge: 'bottom',
    monitor: { x: 0, y: 0, width: 1920, height: 1080 },
  }

  it('ignores non-island commands', () => {
    expect(parseIslandSocketCommand('toggle')).toBeNull()
    expect(parseIslandSocketCommand('open:nuxy://x')).toBeNull()
  })

  it('parses anchor, click, fullscreen and bye', () => {
    expect(parseIslandSocketCommand(`island:anchor ${JSON.stringify(anchor)}`)).toEqual({
      kind: 'anchor',
      anchor,
    })
    expect(parseIslandSocketCommand('island:click')).toEqual({ kind: 'click' })
    expect(parseIslandSocketCommand('island:fullscreen 1')).toEqual({
      kind: 'fullscreen',
      fullscreen: true,
    })
    expect(parseIslandSocketCommand('island:fullscreen 0')).toEqual({
      kind: 'fullscreen',
      fullscreen: false,
    })
    expect(parseIslandSocketCommand('island:bye')).toEqual({ kind: 'bye' })
    expect(parseIslandSocketCommand('island:dismiss')).toEqual({ kind: 'dismiss' })
    expect(
      parseIslandSocketCommand('island:window {"x":0,"y":800,"width":420,"height":240}')
    ).toEqual({ kind: 'window', rect: { x: 0, y: 800, width: 420, height: 240 } })
    expect(parseIslandSocketCommand('island:window {"x":0}')).toEqual({ kind: 'invalid' })
  })

  it('keeps an optional panel rect and drops a malformed one', () => {
    const panel = { x: 0, y: 1043, width: 1920, height: 37 }
    expect(
      parseIslandSocketCommand(`island:anchor ${JSON.stringify({ ...anchor, panel })}`)
    ).toEqual({ kind: 'anchor', anchor: { ...anchor, panel } })
    expect(
      parseIslandSocketCommand(`island:anchor ${JSON.stringify({ ...anchor, panel: { x: 1 } })}`)
    ).toEqual({ kind: 'anchor', anchor })
  })

  it('derives the edge from the panel shape (corner dots are ambiguous)', () => {
    const corner = {
      x: 12,
      y: 1273,
      width: 8,
      height: 8,
      edge: 'left',
      monitor: { x: 0, y: 0, width: 2304, height: 1296 },
      panel: { x: 0, y: 1259, width: 2304, height: 37 },
    }
    const r = parseIslandSocketCommand(`island:anchor ${JSON.stringify(corner)}`) as any
    expect(r.anchor.edge).toBe('bottom')
    const top = { ...corner, y: 10, panel: { x: 0, y: 0, width: 2304, height: 32 } }
    expect(
      (parseIslandSocketCommand(`island:anchor ${JSON.stringify(top)}`) as any).anchor.edge
    ).toBe('top')
    const right = { ...corner, x: 2290, y: 600, panel: { x: 2268, y: 0, width: 36, height: 1296 } }
    expect(
      (parseIslandSocketCommand(`island:anchor ${JSON.stringify(right)}`) as any).anchor.edge
    ).toBe('right')
  })

  it('rejects zero-size window rects (reported before the window is mapped)', () => {
    expect(parseIslandSocketCommand('island:window {"x":0,"y":0,"width":0,"height":0}')).toEqual({
      kind: 'invalid',
    })
  })

  it('returns invalid for malformed island commands', () => {
    expect(parseIslandSocketCommand('island:anchor {nope')).toEqual({ kind: 'invalid' })
    expect(
      parseIslandSocketCommand(`island:anchor ${JSON.stringify({ ...anchor, edge: 'middle' })}`)
    ).toEqual({ kind: 'invalid' })
    expect(parseIslandSocketCommand('island:dance')).toEqual({ kind: 'invalid' })
  })
})

describe('parseIslandInteract', () => {
  it('accepts a click, an action or a scroll step', () => {
    expect(parseIslandInteract({ id: 'a' })).toEqual({ id: 'a' })
    expect(parseIslandInteract({ id: 'a', action: 'next' })).toEqual({ id: 'a', action: 'next' })
    expect(parseIslandInteract({ id: 'a', scroll: -1 })).toEqual({ id: 'a', scroll: -1 })
  })

  it('rejects anything else', () => {
    expect(parseIslandInteract(null)).toBeNull()
    expect(parseIslandInteract({ id: 3 })).toBeNull()
    expect(parseIslandInteract({ id: 'a', action: 3 })).toBeNull()
    expect(parseIslandInteract({ id: 'a', scroll: 2 })).toBeNull()
    expect(parseIslandInteract({ id: 'a', scroll: 1, action: 'x' })).toBeNull()
  })
})
