import { describe, it, expect, vi } from 'vitest'
import { createIslandBridge, ISLAND_IPC } from './island-bridge.js'

function fakeIpc() {
  return { on: vi.fn(), send: vi.fn() }
}

describe('createIslandBridge', () => {
  it('onState forwards only the payload', () => {
    const ipc = fakeIpc()
    const bridge = createIslandBridge(ipc as any)
    const cb = vi.fn()
    bridge.onState(cb)
    expect(ipc.on).toHaveBeenCalledWith(ISLAND_IPC.STATE, expect.any(Function))
    ipc.on.mock.calls[0][1]({ sender: 'x' }, { gen: 1, view: null })
    expect(cb).toHaveBeenCalledWith({ gen: 1, view: null })
  })

  it('interact / closed / ready send on their channels', () => {
    const ipc = fakeIpc()
    const bridge = createIslandBridge(ipc as any)
    bridge.interact({ id: 'a', action: 'snooze' })
    bridge.closed(3)
    bridge.ready()
    bridge.dismiss()
    expect(ipc.send).toHaveBeenCalledWith(ISLAND_IPC.INTERACT, { id: 'a', action: 'snooze' })
    expect(ipc.send).toHaveBeenCalledWith(ISLAND_IPC.CLOSED, 3)
    expect(ipc.send).toHaveBeenCalledWith(ISLAND_IPC.READY)
    expect(ipc.send).toHaveBeenCalledWith(ISLAND_IPC.DISMISS)
  })
})
