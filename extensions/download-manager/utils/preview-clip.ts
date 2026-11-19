/**
 * Preview clips: a short silent loop cut from a finished video download,
 * like a hover preview — ten one-second moments spread over the video,
 * re-encoded once to a small 480p mp4 that plays smoothly in the details panel.
 */

/** How many moments a clip shows. */
export const CLIP_SEGMENTS = 10
/** Length of each moment, in seconds. */
export const CLIP_SEGMENT_SECONDS = 1
/** Videos shorter than this become a single segment from the start. */
const SHORT_VIDEO_SECONDS = 15
/** Longest single segment taken from a short video. */
const SHORT_CLIP_SECONDS = 10
/** Clip height cap; smaller videos keep their size. */
const CLIP_MAX_HEIGHT = 480

const VIDEO_EXTENSIONS = new Set(['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'ts', 'flv', 'wmv'])

export interface ClipSegment {
  start: number
  length: number
}

export function isVideoFile(fileName: string): boolean {
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) return false
  return VIDEO_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase())
}

/**
 * Whether a download is a video. The saved path is checked first: video-downloader
 * names its downloads after the video title, so the name may have no extension.
 */
export function isVideoItem(item: { fileName: string; filePath?: string }): boolean {
  const base = item.filePath ? item.filePath.slice(item.filePath.lastIndexOf('/') + 1) : ''
  return isVideoFile(base) || isVideoFile(item.fileName)
}

const round = (n: number): number => Math.round(n * 100) / 100

/**
 * The moments a clip is cut from: `CLIP_SEGMENTS` one-second segments spread
 * evenly from 5% to 95% of the video (skipping intros and credits), or the
 * first seconds of a short video.
 */
export function clipSegments(duration: number): ClipSegment[] {
  if (!Number.isFinite(duration) || duration <= 0) return []
  if (duration < SHORT_VIDEO_SECONDS) {
    return [{ start: 0, length: round(Math.min(duration, SHORT_CLIP_SECONDS)) }]
  }
  const first = duration * 0.05
  const last = duration * 0.95 - CLIP_SEGMENT_SECONDS
  const step = (last - first) / (CLIP_SEGMENTS - 1)
  return Array.from({ length: CLIP_SEGMENTS }, (_, i) => ({
    start: round(first + i * step),
    length: CLIP_SEGMENT_SECONDS,
  }))
}

/**
 * ffmpeg arguments that cut `segments` from `input` and join them into a
 * silent, faststart H.264 mp4 at `output`. Each segment is its own input
 * with `-ss` before `-i`, so ffmpeg seeks straight to it instead of decoding
 * the whole file.
 */
export function clipFfmpegArgs(input: string, output: string, segments: ClipSegment[]): string[] {
  const inputs = segments.flatMap((s) => [
    '-ss',
    String(s.start),
    '-t',
    String(s.length),
    '-i',
    input,
  ])
  const scaled = segments
    .map(
      (_, i) =>
        `[${i}:v:0]scale=-2:'min(${CLIP_MAX_HEIGHT},ih)',fps=30,setsar=1,format=yuv420p[v${i}]`
    )
    .join(';')
  const joined = `${segments.map((_, i) => `[v${i}]`).join('')}concat=n=${segments.length}:v=1:a=0[out]`
  return [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    ...inputs,
    '-filter_complex',
    `${scaled};${joined}`,
    '-map',
    '[out]',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '30',
    '-movflags',
    '+faststart',
    output,
  ]
}

/** Clip file name for a download: only characters the `nuxy-ext://cache` route accepts. */
export function clipFileName(downloadId: string): string {
  return `${downloadId.replace(/[^A-Za-z0-9_-]/g, '_')}.mp4`
}

/** Seconds from `ffprobe -show_entries format=duration -of default=nw=1:nk=1`. */
export function parseProbeDuration(stdout: string): number {
  const trimmed = stdout.trim()
  return trimmed ? Number(trimmed) : Number.NaN
}

/** ffprobe arguments printing a file's duration in seconds. */
export function probeDurationArgs(input: string): string[] {
  return ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', input]
}
