import { describe, it, expect } from 'vitest'
import {
  DISCONNECT_GRACE_MS,
  OFFLINE_TOAST_THROTTLE_MS,
  applyTransport,
  initialConnectionStatus,
  noteOfflineToast,
  shouldBlockActions,
  statusBarText,
  visibleUi,
  type ConnectionStatusState,
  type TransportSignal,
} from '../utils/connection-status.ts'

function step(
  state: ConnectionStatusState,
  transport: TransportSignal,
  now: number,
  retryInMs: number | null = null
): ConnectionStatusState {
  return applyTransport(state, transport, now, retryInMs)
}

describe('connection status state machine', () => {
  it('starts hidden until we have been connected once', () => {
    let s = initialConnectionStatus()
    expect(visibleUi(s, 0)).toBe('hidden')
    s = step(s, 'connecting', 100)
    expect(visibleUi(s, 100)).toBe('hidden')
    expect(shouldBlockActions(visibleUi(s, 100))).toBe(false)
  })

  it('shows connected after the first successful transport signal', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 1000)
    expect(s.everConnected).toBe(true)
    expect(visibleUi(s, 1000)).toBe('connected')
    expect(shouldBlockActions('connected')).toBe(false)
  })

  it('keeps switches during the 1.5 s disconnect grace', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 1000)
    s = step(s, 'reconnecting', 2000, 8000)
    expect(visibleUi(s, 2000)).toBe('connected')
    expect(visibleUi(s, 2000 + DISCONNECT_GRACE_MS - 1)).toBe('connected')
    expect(visibleUi(s, 2000 + DISCONNECT_GRACE_MS)).toBe('connecting')
  })

  it('shows disconnected after grace when the socket is idle', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 1000)
    s = step(s, 'idle', 2000)
    expect(visibleUi(s, 2000 + DISCONNECT_GRACE_MS)).toBe('disconnected')
    expect(shouldBlockActions('disconnected')).toBe(true)
  })

  it('maps polling to the polling UI with no action block', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 1000)
    s = step(s, 'polling', 2000)
    expect(visibleUi(s, 2000)).toBe('polling')
    expect(shouldBlockActions('polling')).toBe(false)
  })

  it('clears grace immediately on reconnect', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 1000)
    s = step(s, 'reconnecting', 2000, 4000)
    s = step(s, 'connected', 2500)
    expect(visibleUi(s, 2500)).toBe('connected')
    expect(s.disconnectedSince).toBeNull()
  })

  it('throttles offline toasts to once per 5 s', () => {
    let s = initialConnectionStatus()
    s = step(s, 'connected', 0)
    s = step(s, 'idle', 100)
    const first = noteOfflineToast(s, 100 + DISCONNECT_GRACE_MS)
    expect(first.show).toBe(true)
    s = first.state
    const second = noteOfflineToast(s, 100 + DISCONNECT_GRACE_MS + OFFLINE_TOAST_THROTTLE_MS - 1)
    expect(second.show).toBe(false)
    const third = noteOfflineToast(s, 100 + DISCONNECT_GRACE_MS + OFFLINE_TOAST_THROTTLE_MS)
    expect(third.show).toBe(true)
  })

  it('builds status-bar copy for offline / reconnecting / polling', () => {
    const t = (key: string, vars?: Record<string, string | number>) => {
      if (key === 'connection.offlineRetry') return `Offline · retrying in ${vars?.seconds} s`
      if (key === 'connection.offline') return 'Offline'
      if (key === 'connection.polling') return 'Live updates unavailable (polling)'
      if (key === 'connection.reconnecting') return 'Reconnecting…'
      return key
    }
    let s = initialConnectionStatus()
    s = step(s, 'connected', 0)
    s = step(s, 'reconnecting', 100, 8500)
    expect(statusBarText(s, 100 + DISCONNECT_GRACE_MS, t)).toBe('Offline · retrying in 9 s')
    s = step(s, 'idle', 200)
    expect(statusBarText(s, 200 + DISCONNECT_GRACE_MS, t)).toBe('Offline')
    s = step(s, 'polling', 300)
    expect(statusBarText(s, 300, t)).toBe('Live updates unavailable (polling)')
    s = step(s, 'connected', 400)
    expect(statusBarText(s, 400, t)).toBeNull()
  })
})
