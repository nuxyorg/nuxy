import type { LinkInfo } from './link-probe.ts'

export interface LinkProbeState {
  status: 'loading' | 'ready' | 'failed'
  info: LinkInfo | null
  error: string | null
}

export interface LinkNote {
  level: 'error' | 'warning' | 'info'
  /** Locale key; `params` fill it. */
  key: string
  params?: Record<string, string | number>
}

/**
 * What the new-download form should point out about a probed link, most serious
 * first. The download can still be started: these only inform the choice.
 */
export function linkNotes(probe: LinkProbeState | null, freeBytes: number | null): LinkNote[] {
  if (!probe || probe.status === 'loading') return []
  if (probe.status === 'failed' || !probe.info) {
    // The backend's message starts with the same words the note says.
    const reason = (probe.error ?? '').replace(/^Could not reach the server:?\s*/i, '').trim()
    return [
      reason
        ? { level: 'error', key: 'notes.unreachable', params: { reason } }
        : { level: 'error', key: 'notes.unreachableNoReason' },
    ]
  }
  const { info } = probe
  if (info.status !== null && info.status >= 400) {
    return [{ level: 'error', key: 'notes.httpError', params: { status: info.status } }]
  }
  const notes: LinkNote[] = []
  if (info.size !== null && freeBytes !== null && freeBytes < info.size) {
    notes.push({
      level: 'error',
      key: 'notes.noSpace',
      params: { need: info.size, free: freeBytes },
    })
  }
  if (info.kind === 'page') notes.push({ level: 'warning', key: 'notes.page' })
  if (!info.resumable) notes.push({ level: 'info', key: 'notes.noRanges' })
  return notes
}
