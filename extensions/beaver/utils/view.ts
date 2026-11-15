/** Pure view helpers for the Beaver tool (filtering, sorting, formatting). */
import type { FormatView, TabView } from '../types.ts'

/** Tabs whose rows match `query` (title, host or file name), each with its matching rows only. */
export function filterTabs(tabs: TabView[], query: string): TabView[] {
  const q = query.trim().toLowerCase()
  if (!q) return tabs
  return tabs
    .map((tab) => {
      const tabHit = `${tab.title} ${tab.host}`.toLowerCase().includes(q)
      const rows = tabHit
        ? tab.rows
        : tab.rows.filter((r) => `${r.title} ${r.host} ${r.file}`.toLowerCase().includes(q))
      return { ...tab, rows }
    })
    .filter((tab) => tab.rows.length > 0)
}

function height(f: FormatView): number {
  const m = /(\d+)x(\d+)/.exec(f.resolution)
  return m ? Number(m[2]) : 0
}

const hasVideo = (f: FormatView) => !!f.vcodec && f.vcodec !== 'none'
const hasAudio = (f: FormatView) => !!f.acodec && f.acodec !== 'none'

/** Best first: video+audio, then video only, then audio only; higher resolution and bitrate first. */
export function sortFormats(formats: FormatView[]): FormatView[] {
  // Unknown codecs (direct files, some HLS variants) count as video.
  const rank = (f: FormatView) =>
    hasVideo(f) && hasAudio(f) ? 0 : hasAudio(f) && !hasVideo(f) ? 2 : 1
  return [...formats].sort(
    (a, b) => rank(a) - rank(b) || height(b) - height(a) || (b.tbr ?? 0) - (a.tbr ?? 0)
  )
}

export function formatBytes(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** i
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`
}

/** `m:ss` or `h:mm:ss` from seconds. */
export function formatSeconds(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** Minutes since `then`, rounded down (0 = just now). */
export function minutesAgo(then: number, now: number): number {
  return Math.max(0, Math.floor((now - then) / 60_000))
}
