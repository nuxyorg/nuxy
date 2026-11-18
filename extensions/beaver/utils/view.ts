/** Pure view helpers for the Beaver tool (filtering, sorting, formatting). */
import type { FormatView, MediaRowView, TabView } from '../types.ts'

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

/** Row text: its own title, else a direct file's name, else kind and quality. */
export function rowLabel(row: MediaRowView, kindLabel: string): string {
  if (row.title) return row.title
  if (row.direct && row.file) return row.file
  return [kindLabel, row.quality].filter(Boolean).join(' ') || row.file
}

function height(f: FormatView): number {
  const m = /(\d+)x(\d+)/.exec(f.resolution)
  return m ? Number(m[2]) : 0
}

const hasVideo = (f: FormatView) => !!f.vcodec && f.vcodec !== 'none'
const hasAudio = (f: FormatView) => !!f.acodec && f.acodec !== 'none'
/**
 * Audio without video. HLS audio renditions often come without codecs
 * (both `none`), so yt-dlp's "audio only" resolution counts too.
 */
const isAudioOnly = (f: FormatView) =>
  !hasVideo(f) && (hasAudio(f) || f.resolution.trim().toLowerCase() === 'audio only')

/** Entries marked with Space; yt-dlp merges them into one file (`video+audio+…`). */
export interface FormatMarks {
  video: string | null
  audio: string[]
  /** Subtitles to embed, by `SubtitleView.key` (`ytdlp:<lang>` / `page:<mediaId>`). */
  subtitles: string[]
}

/**
 * Toggles `f` in the marks: one video, any number of audio formats. A format
 * that has both streams stands alone; marking a mark again removes it.
 */
export function toggleMark(marks: FormatMarks, f: FormatView, list: FormatView[]): FormatMarks {
  const audioOnly = isAudioOnly(f)
  const muxed = hasAudio(f) && hasVideo(f)
  if (audioOnly) {
    if (marks.audio.includes(f.formatId)) {
      return { ...marks, audio: marks.audio.filter((id) => id !== f.formatId) }
    }
    const marked = list.find((x) => x.formatId === marks.video)
    const video = marked && hasAudio(marked) ? null : marks.video
    return { ...marks, video, audio: [...marks.audio, f.formatId] }
  }
  if (marks.video === f.formatId) return { ...marks, video: null }
  return { ...marks, video: f.formatId, audio: muxed ? [] : marks.audio }
}

/** Toggles a subtitle (by its `SubtitleView.key`) in the marks. */
export function toggleSubtitle(marks: FormatMarks, key: string): FormatMarks {
  const subtitles = marks.subtitles.includes(key)
    ? marks.subtitles.filter((l) => l !== key)
    : [...marks.subtitles, key]
  return { ...marks, subtitles }
}

/** Marked subtitle keys split into yt-dlp languages and page subtitle media ids. */
export function splitSubtitleMarks(keys: string[]): { langs: string[]; page: string[] } {
  const langs: string[] = []
  const page: string[] = []
  for (const key of keys) {
    if (key.startsWith('ytdlp:')) langs.push(key.slice('ytdlp:'.length))
    else if (key.startsWith('page:')) page.push(key.slice('page:'.length))
  }
  return { langs, page }
}

/** yt-dlp `-f` for the marks (`video+audio+…`), or null when no format is marked. */
export function mergedFormatId(marks: FormatMarks): string | null {
  return [marks.video, ...marks.audio].filter(Boolean).join('+') || null
}

/** Best first: video+audio, then video only, then audio only; higher resolution and bitrate first. */
export function sortFormats(formats: FormatView[]): FormatView[] {
  // Unknown codecs (direct files, some HLS variants) count as video.
  const rank = (f: FormatView) => (hasVideo(f) && hasAudio(f) ? 0 : isAudioOnly(f) ? 2 : 1)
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
