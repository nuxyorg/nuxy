// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { KeyboardController } from '../controllers/keyboard-controller.ts'
import type { ShellAction } from '@nuxyorg/core'

describe('KeyboardController', () => {
  const returnToShell = vi.fn()
  const setHoldProgress = vi.fn()
  const getHoldMs = vi.fn(() => 800)
  let keyActions: ShellAction[] = []
  let controller: KeyboardController

  beforeEach(() => {
    vi.useFakeTimers()
    returnToShell.mockClear()
    setHoldProgress.mockClear()
    getHoldMs.mockClear()
    keyActions = []

    window.core = {
      shell: {
        getShellActionsGetter: () => () => keyActions,
      },
      window: { quit: vi.fn() },
    } as never

    controller = new KeyboardController({
      isCommandPaletteOpen: () => false,
      isToolActive: () => true,
      toggleCommandPalette: vi.fn(),
      closeCommandPalette: vi.fn(),
      returnToShell,
      clearQueryAndEsc: vi.fn(),
      setHoldProgress,
      getHoldMs,
      hasCommandPaletteActions: vi.fn(() => false),
      hasActiveToolSettings: vi.fn(() => false),
      openActiveToolSettings: vi.fn(),
    })
    controller.bind()
  })

  afterEach(() => {
    controller.destroy()
    vi.useRealTimers()
  })

  it('does not return to shell on repeated Escape after hold completes', () => {
    let editMode = true
    keyActions = [
      {
        key: 'Escape',
        label: 'Hold Esc to exit',
        hint: 'hold Esc',
        trigger: 'hold',
        activeOn: () => editMode,
        handler: () => {
          editMode = false
        },
      },
    ]

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(setHoldProgress).toHaveBeenCalledWith({ ms: 800, hint: 'hold Esc' })

    vi.advanceTimersByTime(800)
    expect(editMode).toBe(false)
    expect(returnToShell).not.toHaveBeenCalled()

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })
    )
    expect(returnToShell).not.toHaveBeenCalled()
  })

  it('leaves Escape to the command palette while it is open (submenu back-navigation)', () => {
    controller.destroy()
    const closeCommandPalette = vi.fn()
    controller = new KeyboardController({
      isCommandPaletteOpen: () => true,
      isToolActive: () => true,
      toggleCommandPalette: vi.fn(),
      closeCommandPalette,
      returnToShell,
      clearQueryAndEsc: vi.fn(),
      setHoldProgress,
      getHoldMs,
      hasCommandPaletteActions: vi.fn(() => true),
      hasActiveToolSettings: vi.fn(() => false),
      openActiveToolSettings: vi.fn(),
    })
    controller.bind()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(closeCommandPalette).not.toHaveBeenCalled()
    expect(returnToShell).not.toHaveBeenCalled()
  })

  it('returns to shell on a single Escape when no action matches', () => {
    keyActions = []

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(returnToShell).toHaveBeenCalledTimes(1)
  })

  it('clears hold progress when the held key is released early', () => {
    keyActions = [
      {
        key: 'Escape',
        label: 'Hold Esc to exit',
        hint: 'hold Esc',
        trigger: 'hold',
        handler: vi.fn(),
      },
    ]

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(setHoldProgress).toHaveBeenCalledWith({ ms: 800, hint: 'hold Esc' })

    setHoldProgress.mockClear()
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
    expect(setHoldProgress).toHaveBeenCalledWith(null)
  })

  it('uses the configured hold duration from settings', () => {
    getHoldMs.mockReturnValue(400)
    keyActions = [
      {
        key: 'Delete',
        label: 'Delete',
        hint: 'Del',
        trigger: 'hold',
        handler: vi.fn(),
      },
    ]

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(getHoldMs).toHaveBeenCalled()
    expect(setHoldProgress).toHaveBeenCalledWith({ ms: 400, hint: 'Del' })
  })

  it('routes ArrowDown from the omnibar input to tool key actions', () => {
    const handler = vi.fn()
    keyActions = [{ key: 'ArrowDown', label: '', handler, allowRepeat: true }]

    const omniInput = document.createElement('input')
    omniInput.className = 'nuxy-shell-omni-bar__input'
    document.body.appendChild(omniInput)
    omniInput.focus()

    omniInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    )

    expect(handler).toHaveBeenCalledTimes(1)
    omniInput.remove()
  })

  describe('native clipboard keys in text fields', () => {
    let input: HTMLInputElement
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', {
        key,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
      input.dispatchEvent(e)
      return e
    }

    beforeEach(() => {
      input = document.createElement('input')
      input.className = 'nuxy-shell-omni-bar__input'
      input.value = 'hello world'
      document.body.appendChild(input)
      input.focus()
    })

    afterEach(() => input.remove())

    it.each(['c', 'x'])(
      'lets Ctrl+%s copy/cut the selected text instead of a tool action',
      (key) => {
        const handler = vi.fn()
        keyActions = [{ key, modifiers: ['ctrl'], label: 'tool', handler }]
        input.setSelectionRange(0, 5)
        const e = press(key)
        expect(handler).not.toHaveBeenCalled()
        expect(e.defaultPrevented).toBe(false)
      }
    )

    it('runs the tool Ctrl+C action when nothing is selected', () => {
      const handler = vi.fn()
      keyActions = [{ key: 'c', modifiers: ['ctrl'], label: 'tool', handler }]
      input.setSelectionRange(3, 3)
      const e = press('c')
      expect(handler).toHaveBeenCalledTimes(1)
      expect(e.defaultPrevented).toBe(true)
    })

    it('still runs other Ctrl shortcuts with a selection', () => {
      const handler = vi.fn()
      keyActions = [{ key: 'r', modifiers: ['ctrl'], label: 'tool', handler }]
      input.setSelectionRange(0, 5)
      press('r')
      expect(handler).toHaveBeenCalledTimes(1)
    })
  })

  it('reports a hold released before completion, never one that completed', () => {
    const toast = vi.fn()
    window.UI = { toast } as never
    const onHoldReleasedEarly = vi.fn()
    controller.destroy()
    controller = new KeyboardController({
      isCommandPaletteOpen: () => false,
      isToolActive: () => true,
      toggleCommandPalette: vi.fn(),
      closeCommandPalette: vi.fn(),
      returnToShell,
      clearQueryAndEsc: vi.fn(),
      setHoldProgress,
      getHoldMs,
      hasCommandPaletteActions: vi.fn(() => false),
      hasActiveToolSettings: vi.fn(() => false),
      openActiveToolSettings: vi.fn(),
      onHoldReleasedEarly,
    })
    controller.bind()

    keyActions = [
      { key: 'Delete', label: 'Remove from List', hint: 'Del', trigger: 'hold', handler: vi.fn() },
    ]

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Delete', bubbles: true }))
    expect(onHoldReleasedEarly).toHaveBeenCalledWith(keyActions[0])
    // The shell decides how to nudge (footer shimmer); the keyboard layer never toasts.
    expect(toast).not.toHaveBeenCalled()

    onHoldReleasedEarly.mockClear()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    vi.advanceTimersByTime(800)
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Delete', bubbles: true }))
    expect(keyActions[0].handler).toHaveBeenCalled()
    expect(onHoldReleasedEarly).not.toHaveBeenCalled()
  })

  it('opens active tool settings on Ctrl+. when the active tool has settings', () => {
    const openActiveToolSettings = vi.fn()
    controller.destroy()
    controller = new KeyboardController({
      isCommandPaletteOpen: () => false,
      isToolActive: () => true,
      toggleCommandPalette: vi.fn(),
      closeCommandPalette: vi.fn(),
      returnToShell,
      clearQueryAndEsc: vi.fn(),
      setHoldProgress,
      getHoldMs,
      hasCommandPaletteActions: vi.fn(() => false),
      hasActiveToolSettings: vi.fn(() => true),
      openActiveToolSettings,
    })
    controller.bind()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', ctrlKey: true, bubbles: true }))
    expect(openActiveToolSettings).toHaveBeenCalledTimes(1)
  })

  it('does not open settings on Ctrl+. when the active tool has none', () => {
    const openActiveToolSettings = vi.fn()
    controller.destroy()
    controller = new KeyboardController({
      isCommandPaletteOpen: () => false,
      isToolActive: () => true,
      toggleCommandPalette: vi.fn(),
      closeCommandPalette: vi.fn(),
      returnToShell,
      clearQueryAndEsc: vi.fn(),
      setHoldProgress,
      getHoldMs,
      hasCommandPaletteActions: vi.fn(() => false),
      hasActiveToolSettings: vi.fn(() => false),
      openActiveToolSettings,
    })
    controller.bind()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', ctrlKey: true, bubbles: true }))
    expect(openActiveToolSettings).not.toHaveBeenCalled()
  })

  describe('list focus rule: unmodified row keys never fire from the omnibar', () => {
    let input: HTMLInputElement
    const press = (key: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
      input.dispatchEvent(e)
      return e
    }

    beforeEach(() => {
      input = document.createElement('input')
      input.className = 'nuxy-shell-omni-bar__input'
      document.body.appendChild(input)
      input.focus()
    })

    afterEach(() => input.remove())

    it.each([' ', 'Delete', 'x'])('leaves %j to the omnibar', (key) => {
      const handler = vi.fn()
      keyActions = [{ key, label: 'Row action', handler }]
      const e = press(key)
      expect(handler).not.toHaveBeenCalled()
      expect(e.defaultPrevented).toBe(false)
    })

    it('still routes modified row keys (Shift+Delete)', () => {
      const handler = vi.fn()
      keyActions = [{ key: 'Delete', modifiers: ['shift'], label: 'Remove', handler }]
      press('Delete', { shiftKey: true })
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it('still routes Backspace (back on an empty omnibar)', () => {
      const handler = vi.fn()
      keyActions = [{ key: 'Backspace', label: 'Back', handler }]
      press('Backspace')
      expect(handler).toHaveBeenCalledTimes(1)
    })

    it('routes Space and Delete once the list has focus (omnibar disabled)', () => {
      const handler = vi.fn()
      keyActions = [
        { key: ' ', label: 'Toggle', handler },
        { key: 'Delete', label: 'Remove', handler },
      ]
      input.blur()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
      expect(handler).toHaveBeenCalledTimes(2)
    })
  })

  it('routes keyboard events to flattened display-group children', () => {
    const up = vi.fn()
    const down = vi.fn()
    keyActions = [
      {
        label: 'Navigate',
        hint: '↑↓',
        children: [
          { key: 'ArrowUp', label: '', handler: up },
          { key: 'ArrowDown', label: '', handler: down },
        ],
      },
    ]

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(up).toHaveBeenCalledTimes(1)
    expect(down).toHaveBeenCalledTimes(1)
  })
})
