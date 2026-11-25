import type { IpcRenderer } from 'electron'

/** IPC channels between the island window page and the main process. */
export const ISLAND_IPC = {
  /** main → page: `{ gen, view }` (view null = animate closed). */
  STATE: 'island:state',
  /** page → main: `{ id, action?, scroll? }` click, action button or one wheel step. */
  INTERACT: 'island:interact',
  /** page → main: close animation for `gen` finished; the window may hide. */
  CLOSED: 'island:closed',
  /** page → main: page script is listening. */
  READY: 'island:ready',
  /** page → main: click on the transparent area around the island. */
  DISMISS: 'island:dismiss',
} as const

export interface IslandStateMessage {
  gen: number
  view: unknown
}

export interface IslandBridge {
  onState: (cb: (msg: IslandStateMessage) => void) => void
  interact: (payload: { id: string; action?: string; scroll?: 1 | -1 }) => void
  closed: (gen: number) => void
  ready: () => void
  dismiss: () => void
}

/** Exposed as `window.nuxyIsland`; only the island window's page uses it. */
export function createIslandBridge(ipc: Pick<IpcRenderer, 'on' | 'send'>): IslandBridge {
  return {
    onState: (cb) => {
      ipc.on(ISLAND_IPC.STATE, (_e, msg: IslandStateMessage) => cb(msg))
    },
    interact: (payload) => ipc.send(ISLAND_IPC.INTERACT, payload),
    closed: (gen) => ipc.send(ISLAND_IPC.CLOSED, gen),
    ready: () => ipc.send(ISLAND_IPC.READY),
    dismiss: () => ipc.send(ISLAND_IPC.DISMISS),
  }
}
