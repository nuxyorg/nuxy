import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ShellController } from '../controller.ts'

vi.hoisted(() => {
  ;(globalThis as any).window = {
    innerWidth: 1920,
    innerHeight: 1080,
    UI: { toast: vi.fn() },
    core: {
      ipc: { invoke: vi.fn(async () => ({ success: true, data: { items: [] } })) },
      shell: {
        registerShellActions: vi.fn(),
        refreshShellActions: vi.fn(),
        resetToolState: vi.fn(),
        setSearchPlaceholder: vi.fn(),
      },
      events: { on: vi.fn(() => () => {}) },
      deeplink: { dispatch: vi.fn() },
      window: { esc: vi.fn() },
    },
  }
  ;(globalThis as any).document = {
    documentElement: { style: { zoom: '' } },
    createTreeWalker: vi.fn(() => ({ nextNode: vi.fn() })),
  }
  ;(globalThis as any).requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0)
})

const toolA = {
  id: 'com.test.a',
  manifest: { id: 'com.test.a', name: 'A', version: '1', type: 'tool' },
}
const toolB = {
  id: 'com.test.b',
  manifest: { id: 'com.test.b', name: 'B', version: '1', type: 'tool' },
}

function makeCtrl() {
  const ctrl = new ShellController(() => {})
  ctrl.tools.setTools([toolA, toolB] as never[])
  return ctrl
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('returnToShell with a tool exit animation', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('closes the tool at once when no exit animation is bound', () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.a')
    ctrl.returnToShell()
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('keeps the tool active (and the window at its size) until the exit finishes', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.a')
    const exit = deferred()
    const play = vi.fn(() => exit.promise)
    ctrl.refs.playToolExit = play
    ctrl.returnToShell()
    expect(play).toHaveBeenCalledTimes(1)
    expect(ctrl.state.activeTool).toBe('com.test.a')
    exit.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('ignores a second return while the exit runs', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.a')
    const exit = deferred()
    const play = vi.fn(() => exit.promise)
    ctrl.refs.playToolExit = play
    ctrl.returnToShell()
    ctrl.returnToShell()
    expect(play).toHaveBeenCalledTimes(1)
    exit.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('does not close a tool that was opened while the exit ran', async () => {
    const ctrl = makeCtrl()
    ctrl.openTool('com.test.a')
    const exit = deferred()
    ctrl.refs.playToolExit = () => exit.promise
    ctrl.returnToShell()
    ctrl.openTool('com.test.b')
    exit.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(ctrl.state.activeTool).toBe('com.test.b')
  })
})
