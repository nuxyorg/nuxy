export type MediaFamily = 'image' | 'audio' | 'video' | 'pdf' | 'text' | 'unknown'

export type ConvertMode = 'single' | 'combine' | 'each' | 'archive'

export type ConvertBinary = 'magick' | 'ffmpeg' | 'pdftoppm' | 'zip' | null

export interface TargetFormat {
  id: string
  ext: string
  label: string
  /** Binary required to produce this target from the source family. */
  binary: ConvertBinary
  /**
   * `single` — one file in/out.
   * `combine` — N images → one multi-page/animated file.
   * `each` — N files → N outputs (same target format).
   * `archive` — N files → one zip.
   */
  mode: ConvertMode
}

const IMAGE_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'avif',
  'ico',
  'tif',
  'tiff',
])
const AUDIO_EXT = new Set(['mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a', 'opus', 'wma'])
const VIDEO_EXT = new Set(['mp4', 'webm', 'mkv', 'avi', 'mov', 'm4v', 'ogv'])
const TEXT_EXT = new Set(['txt', 'md', 'html', 'htm', 'css', 'json', 'xml', 'csv'])

const IMAGE_TARGETS: TargetFormat[] = [
  { id: 'png', ext: 'png', label: 'PNG', binary: 'magick', mode: 'single' },
  { id: 'jpeg', ext: 'jpg', label: 'JPEG', binary: 'magick', mode: 'single' },
  { id: 'webp', ext: 'webp', label: 'WebP', binary: 'magick', mode: 'single' },
  { id: 'gif', ext: 'gif', label: 'GIF', binary: 'magick', mode: 'single' },
  { id: 'bmp', ext: 'bmp', label: 'BMP', binary: 'magick', mode: 'single' },
  { id: 'avif', ext: 'avif', label: 'AVIF', binary: 'magick', mode: 'single' },
  { id: 'ico', ext: 'ico', label: 'ICO', binary: 'magick', mode: 'single' },
  { id: 'pdf', ext: 'pdf', label: 'PDF', binary: 'magick', mode: 'single' },
]

/** N images → one file. */
const BATCH_COMBINE_TARGETS: TargetFormat[] = [
  { id: 'pdf', ext: 'pdf', label: 'PDF (combine)', binary: 'magick', mode: 'combine' },
  { id: 'gif', ext: 'gif', label: 'GIF (animated)', binary: 'magick', mode: 'combine' },
  { id: 'tiff', ext: 'tiff', label: 'TIFF (combine)', binary: 'magick', mode: 'combine' },
]

const AUDIO_TARGETS: TargetFormat[] = [
  { id: 'mp3', ext: 'mp3', label: 'MP3', binary: 'ffmpeg', mode: 'single' },
  { id: 'wav', ext: 'wav', label: 'WAV', binary: 'ffmpeg', mode: 'single' },
  { id: 'flac', ext: 'flac', label: 'FLAC', binary: 'ffmpeg', mode: 'single' },
  { id: 'ogg', ext: 'ogg', label: 'OGG', binary: 'ffmpeg', mode: 'single' },
  { id: 'aac', ext: 'aac', label: 'AAC', binary: 'ffmpeg', mode: 'single' },
  { id: 'm4a', ext: 'm4a', label: 'M4A', binary: 'ffmpeg', mode: 'single' },
]

const VIDEO_TARGETS: TargetFormat[] = [
  { id: 'mp4', ext: 'mp4', label: 'MP4', binary: 'ffmpeg', mode: 'single' },
  { id: 'webm', ext: 'webm', label: 'WebM', binary: 'ffmpeg', mode: 'single' },
  { id: 'mkv', ext: 'mkv', label: 'MKV', binary: 'ffmpeg', mode: 'single' },
  { id: 'gif', ext: 'gif', label: 'GIF', binary: 'ffmpeg', mode: 'single' },
]

const PDF_TARGETS: TargetFormat[] = [
  { id: 'png', ext: 'png', label: 'PNG', binary: 'pdftoppm', mode: 'single' },
  { id: 'jpeg', ext: 'jpg', label: 'JPEG', binary: 'pdftoppm', mode: 'single' },
]

const ZIP_TARGET: TargetFormat = {
  id: 'zip',
  ext: 'zip',
  label: 'ZIP',
  binary: 'zip',
  mode: 'archive',
}

/** Last path segment extension, lowercased, without the dot. */
export function extOf(path: string): string {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function detectFamily(path: string): MediaFamily {
  const ext = extOf(path)
  if (ext === 'pdf') return 'pdf'
  if (IMAGE_EXT.has(ext)) return 'image'
  if (AUDIO_EXT.has(ext)) return 'audio'
  if (VIDEO_EXT.has(ext)) return 'video'
  if (TEXT_EXT.has(ext)) return 'text'
  return 'unknown'
}

function sameFamily(paths: string[], family: MediaFamily): boolean {
  return paths.length > 0 && paths.every((p) => detectFamily(p) === family)
}

function asEach(targets: TargetFormat[], count: number): TargetFormat[] {
  return targets.map((t) => ({
    ...t,
    id: `each-${t.id}`,
    mode: 'each' as const,
    label: `${t.label} × ${count}`,
  }))
}

function filterOutSourceExt(targets: TargetFormat[], paths: string[]): TargetFormat[] {
  const srcExts = new Set(paths.map((p) => extOf(p)))
  const onlyJpeg = [...srcExts].every((e) => e === 'jpg' || e === 'jpeg')
  return targets.filter((t) => {
    if (srcExts.has(t.ext)) return false
    if ((t.id === 'jpeg' || t.id.endsWith('-jpeg') || t.ext === 'jpg') && onlyJpeg) return false
    return true
  })
}

/** Target formats for a source path, excluding the source’s own extension. */
export function targetsFor(path: string): TargetFormat[] {
  return targetsForPaths([path])
}

/**
 * Targets for one or many paths.
 * - 2+ any files → ZIP
 * - 2+ same-family media → N→N (`each`) plus, for images, combine (PDF/GIF/TIFF)
 */
export function targetsForPaths(paths: string[]): TargetFormat[] {
  const list = paths.filter(Boolean)
  if (list.length === 0) return []

  if (list.length >= 2) {
    const out: TargetFormat[] = [{ ...ZIP_TARGET, label: `ZIP (${list.length})` }]

    if (sameFamily(list, 'image')) {
      out.push(...BATCH_COMBINE_TARGETS.map((t) => ({ ...t })))
      out.push(...filterOutSourceExt(asEach(IMAGE_TARGETS, list.length), list))
    } else if (sameFamily(list, 'audio')) {
      out.push(...filterOutSourceExt(asEach(AUDIO_TARGETS, list.length), list))
    } else if (sameFamily(list, 'video')) {
      out.push(...filterOutSourceExt(asEach(VIDEO_TARGETS, list.length), list))
    } else if (sameFamily(list, 'pdf')) {
      out.push(...asEach(PDF_TARGETS, list.length))
    }

    return out
  }

  const path = list[0]!
  const family = detectFamily(path)
  const src = extOf(path)
  const singles =
    family === 'image'
      ? IMAGE_TARGETS
      : family === 'audio'
        ? AUDIO_TARGETS
        : family === 'video'
          ? VIDEO_TARGETS
          : family === 'pdf'
            ? PDF_TARGETS
            : []

  return singles.filter((t) => {
    if (t.ext === src) return false
    if ((t.id === 'jpeg' || t.ext === 'jpg') && (src === 'jpg' || src === 'jpeg')) return false
    return true
  })
}

export function findTarget(path: string, targetId: string): TargetFormat | null {
  return targetsFor(path).find((t) => t.id === targetId) ?? null
}

export function findTargetForPaths(paths: string[], targetId: string): TargetFormat | null {
  return targetsForPaths(paths).find((t) => t.id === targetId) ?? null
}

/** True when every path is an image (usable as a combine batch). */
export function isImageBatch(paths: string[]): boolean {
  return paths.length >= 2 && paths.every((p) => detectFamily(p) === 'image')
}

/** True when there are 2+ paths of any kind. */
export function isMultiBatch(paths: string[]): boolean {
  return paths.length >= 2
}

/** Package hint when a required converter binary is missing. */
export function missingPackages(binary: ConvertBinary): string[] {
  if (binary === 'magick') return ['imagemagick']
  if (binary === 'ffmpeg') return ['ffmpeg']
  if (binary === 'zip') return ['zip']
  if (binary === 'pdftoppm') return ['poppler']
  return []
}
