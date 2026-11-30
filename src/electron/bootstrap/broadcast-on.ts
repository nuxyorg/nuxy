/**
 * Renderer-side subscription helper for `ext:broadcast` (see spec 01).
 * Main sends `ext:broadcast` with (senderExtId, channel, data); this filters
 * by extId+channel and enforces the public-broadcast allow-list for foreign
 * subscribers.
 */

export type BroadcastHandler = (data: unknown) => void

export type BroadcastOnOptions = {
  /** When set and different from the source extId, the channel must be public. */
  subscriberExtId?: string
}

type IpcRendererLike = {
  on: (channel: string, listener: (...args: unknown[]) => void) => void
  off: (channel: string, listener: (...args: unknown[]) => void) => void
}

const publicBroadcasts = new Map<string, Set<string>>()

/** Test / kernel hydrate: replace the public-broadcast allow-list. */
export function setPublicBroadcasts(map: Record<string, string[]>): void {
  publicBroadcasts.clear()
  for (const [extId, channels] of Object.entries(map)) {
    publicBroadcasts.set(extId, new Set(channels))
  }
}

export function isPublicBroadcastChannel(extId: string, channel: string): boolean {
  return publicBroadcasts.get(extId)?.has(channel) ?? false
}

function maySubscribe(sourceExtId: string, channel: string, subscriberExtId?: string): boolean {
  if (!subscriberExtId || subscriberExtId === sourceExtId) return true
  return isPublicBroadcastChannel(sourceExtId, channel)
}

/**
 * Build `window.core.ipc.on`. One shared `ext:broadcast` listener fans out to
 * matching handlers; returns an unsubscribe function.
 */
export function createBroadcastOn(ipcRenderer: IpcRendererLike): {
  on: (
    extId: string,
    channel: string,
    handler: BroadcastHandler,
    options?: BroadcastOnOptions
  ) => () => void
} {
  type Entry = { extId: string; channel: string; handler: BroadcastHandler }
  const entries = new Set<Entry>()

  const fanOut = (_event: unknown, senderExtId: unknown, channel: unknown, data: unknown): void => {
    if (typeof senderExtId !== 'string' || typeof channel !== 'string') return
    for (const entry of entries) {
      if (entry.extId === senderExtId && entry.channel === channel) entry.handler(data)
    }
  }

  let listening = false
  const ensureListening = (): void => {
    if (listening) return
    listening = true
    ipcRenderer.on('ext:broadcast', fanOut)
  }

  const on = (
    extId: string,
    channel: string,
    handler: BroadcastHandler,
    options?: BroadcastOnOptions
  ): (() => void) => {
    if (!maySubscribe(extId, channel, options?.subscriberExtId)) {
      return () => {}
    }
    ensureListening()
    const entry: Entry = { extId, channel, handler }
    entries.add(entry)
    return () => {
      entries.delete(entry)
    }
  }

  return { on }
}
