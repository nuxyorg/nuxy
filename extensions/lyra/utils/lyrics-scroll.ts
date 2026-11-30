/** Optical center for the active lyric line (slightly above mid-viewport). */
export const LYRICS_ANCHOR = 0.45
const AUTO_RESUME_MS = 4_000

export function targetScrollTop(
  lineTop: number,
  lineHeight: number,
  viewportHeight: number,
  anchor = LYRICS_ANCHOR
): number {
  return lineTop + lineHeight / 2 - viewportHeight * anchor
}

export type FollowMode = 'follow' | 'manual'

export interface FollowScroll {
  mode: FollowMode
  noteManualScroll(nowMs: number): void
  resume(): void
  /** Advance timers; returns the mode after auto-resume check. */
  tick(nowMs: number): FollowMode
}

export function createFollowScroll(): FollowScroll {
  let mode: FollowMode = 'follow'
  let lastManual = 0
  return {
    get mode() {
      return mode
    },
    noteManualScroll(nowMs: number) {
      mode = 'manual'
      lastManual = nowMs
    },
    resume() {
      mode = 'follow'
    },
    tick(nowMs: number) {
      if (mode === 'manual' && nowMs - lastManual >= AUTO_RESUME_MS) mode = 'follow'
      return mode
    },
  }
}
