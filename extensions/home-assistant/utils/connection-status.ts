/**
 * UI connection overlay for "was live, then lost HA" (spec 02).
 * Initial misconfig / bad token still use `connection-error.ts`.
 */

export const DISCONNECT_GRACE_MS = 1500
export const OFFLINE_TOAST_THROTTLE_MS = 5000

/** Signals from the backend `connection` broadcast (and local REST fallback). */
export type TransportSignal =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'idle'
  | 'polling'
  | 'auth_failed'
  | 'disconnected'

/** What tiles / chips / action gates should render. */
export type LiveConnectionUi = 'hidden' | 'connected' | 'connecting' | 'disconnected' | 'polling'

export interface ConnectionStatusState {
  transport: TransportSignal
  everConnected: boolean
  /** Wall-clock when we left `connected` (grace starts here). */
  disconnectedSince: number | null
  lastOfflineToastAt: number
  /** Next reconnect delay from the backend, when known. */
  retryInMs: number | null
}

export function initialConnectionStatus(): ConnectionStatusState {
  return {
    transport: 'connecting',
    everConnected: false,
    disconnectedSince: null,
    lastOfflineToastAt: Number.NEGATIVE_INFINITY,
    retryInMs: null,
  }
}

export function applyTransport(
  prev: ConnectionStatusState,
  transport: TransportSignal,
  now: number,
  retryInMs: number | null = null
): ConnectionStatusState {
  if (transport === 'connected') {
    return {
      ...prev,
      transport,
      everConnected: true,
      disconnectedSince: null,
      retryInMs: null,
    }
  }
  if (transport === 'polling') {
    return {
      ...prev,
      transport,
      everConnected: true,
      disconnectedSince: null,
      retryInMs: null,
    }
  }
  // Lost / never had a live socket.
  const leftLive = prev.transport === 'connected' || prev.transport === 'polling'
  return {
    ...prev,
    transport,
    disconnectedSince: leftLive ? now : (prev.disconnectedSince ?? now),
    retryInMs: typeof retryInMs === 'number' ? retryInMs : prev.retryInMs,
  }
}

export function visibleUi(state: ConnectionStatusState, now: number): LiveConnectionUi {
  if (state.transport === 'connected') return 'connected'
  if (state.transport === 'polling') return 'polling'
  if (!state.everConnected) return 'hidden'
  if (state.disconnectedSince != null && now - state.disconnectedSince < DISCONNECT_GRACE_MS) {
    return 'connected'
  }
  if (state.transport === 'connecting' || state.transport === 'reconnecting') {
    return 'connecting'
  }
  return 'disconnected'
}

export function shouldBlockActions(ui: LiveConnectionUi): boolean {
  return ui === 'disconnected' || ui === 'connecting'
}

export function noteOfflineToast(
  state: ConnectionStatusState,
  now: number
): { show: boolean; state: ConnectionStatusState } {
  if (now - state.lastOfflineToastAt < OFFLINE_TOAST_THROTTLE_MS) {
    return { show: false, state }
  }
  return { show: true, state: { ...state, lastOfflineToastAt: now } }
}

export function statusBarText(
  state: ConnectionStatusState,
  now: number,
  t: (key: string, vars?: Record<string, string | number>) => string
): string | null {
  const ui = visibleUi(state, now)
  if (ui === 'polling') return t('connection.polling')
  if (ui === 'connecting') {
    if (state.retryInMs != null && state.disconnectedSince != null) {
      const elapsed = now - state.disconnectedSince
      const left = Math.max(0, state.retryInMs - Math.max(0, elapsed - DISCONNECT_GRACE_MS))
      const seconds = Math.max(1, Math.ceil(left / 1000))
      return t('connection.offlineRetry', { seconds })
    }
    return t('connection.reconnecting')
  }
  if (ui === 'disconnected') return t('connection.offline')
  return null
}

/** Chip label on tiles/cards. */
export function chipLabel(
  ui: LiveConnectionUi,
  t: (key: string) => string,
  opts?: { compact?: boolean }
): string | null {
  if (ui === 'disconnected') {
    return opts?.compact ? '' : t('connection.disconnected')
  }
  if (ui === 'connecting') return t('connection.reconnecting')
  return null
}
