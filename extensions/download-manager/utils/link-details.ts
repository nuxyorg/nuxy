import { formatBytes } from './format.ts'
import { formatDuration, type LinkInfo, type MediaInfo } from './link-probe.ts'
import type { DetailRow } from './details.ts'

type Translate = (key: string, params?: Record<string, string | number>) => string

const CODEC_NAMES: Record<string, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
  h265: 'HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  vp8: 'VP8',
  mpeg4: 'MPEG-4',
  aac: 'AAC',
  mp3: 'MP3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  ac3: 'AC-3',
  eac3: 'E-AC-3',
  png: 'PNG',
  mjpeg: 'JPEG',
  webp: 'WebP',
  gif: 'GIF',
}

const codecName = (codec: string): string => CODEC_NAMES[codec] ?? codec.toUpperCase()

/** "1920×1080 · H.264 · AAC" */
export function mediaSummary(media: MediaInfo): string {
  return [
    media.width && media.height ? `${media.width}×${media.height}` : null,
    media.videoCodec ? codecName(media.videoCodec) : null,
    media.audioCodec ? codecName(media.audioCodec) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "Video · MP4": the kind, with the media subtype when it says more than "binary". */
export function linkKindLabel(info: LinkInfo, t: Translate): string {
  const kind = t(`link.kind.${info.kind}`)
  const sub = info.contentType?.split('/')[1]?.replace(/^x-/, '') ?? ''
  if (!sub || sub === 'octet-stream' || /[.+]/.test(sub)) return kind
  return `${kind} · ${sub.toUpperCase()}`
}

/** "3.96 Mb/s" */
function formatBitRate(bps: number): string {
  return bps >= 1e6 ? `${(bps / 1e6).toFixed(2)} Mb/s` : `${Math.round(bps / 1e3)} kb/s`
}

export interface LinkDetailsInput {
  info: LinkInfo
  media: MediaInfo | null
  freeBytes: number | null
  /** The form's folder, as written. */
  dir: string
}

/** Properties of a probed link for the form's details panel; unknown facts are left out. */
export function linkDetailRows(
  { info, media, freeBytes, dir }: LinkDetailsInput,
  t: Translate,
  formatDate: (iso: string) => string
): DetailRow[] {
  const rows: DetailRow[] = []
  rows.push({
    label: t('link.size'),
    value: info.size !== null ? formatBytes(info.size) : t('link.unknownSize'),
  })
  if (info.contentType) rows.push({ label: t('link.type'), value: info.contentType })
  if (media) {
    const summary = mediaSummary(media)
    if (summary) {
      const label = media.videoCodec
        ? 'link.video'
        : info.kind === 'image'
          ? 'link.image'
          : 'link.audio'
      rows.push({ label: t(label), value: summary })
    }
    if (media.durationSec && info.kind !== 'image') {
      rows.push({ label: t('link.duration'), value: formatDuration(media.durationSec) })
    }
    if (media.bitRate && info.kind !== 'image') {
      rows.push({ label: t('link.bitrate'), value: formatBitRate(media.bitRate) })
    }
  }
  const first = info.hosts[0]
  const last = info.hosts.at(-1)
  if (first) rows.push({ label: t('link.source'), value: first })
  if (last && last !== first) rows.push({ label: t('link.servedFrom'), value: last })
  if (info.lastModified)
    rows.push({ label: t('link.modified'), value: formatDate(info.lastModified) })
  rows.push({
    label: t('link.resume'),
    value: t(info.resumable ? 'link.resumeYes' : 'link.resumeNo'),
  })
  if (freeBytes !== null) {
    rows.push({
      label: t('link.free'),
      value: t('link.freeIn', { free: formatBytes(freeBytes), dir }),
    })
  }
  return rows
}
