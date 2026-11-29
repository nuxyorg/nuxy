import type { CoreContext } from '@nuxyorg/extension-sdk'
import { detectFamily, extOf } from './formats.ts'
import { EXT_ID } from './ipc.ts'
import { basenameOf } from './save.ts'
import type { FilePreview, PreviewMetaRow } from '../types.ts'

export const IMAGE_PREVIEW_MAX = 12 * 1024 * 1024
export const TEXT_PREVIEW_BYTES = 8 * 1024

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
}

function runSpawn(
  shell: CoreContext['shell'],
  cmd: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    let stdout = ''
    let done = false
    const handle = shell.spawn(cmd, args)
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stdout })
    }
    const timer = setTimeout(() => {
      finish(null)
      handle.kill('SIGKILL')
    }, timeoutMs)
    handle.onData((chunk) => {
      stdout += chunk
    })
    handle.onClose(finish)
  })
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ''
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return `${m}:${String(r).padStart(2, '0')}`
}

function formatBytes(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

let previewSeq = 0

async function writeCachePreview(
  core: CoreContext,
  bytes: Uint8Array,
  ext: string
): Promise<string | null> {
  const safeExt = /^[a-z0-9]{2,5}$/i.test(ext) ? ext.toLowerCase() : 'png'
  const name = `preview-${Date.now()}-${++previewSeq}.${safeExt}`
  try {
    const dir = await core.fs.cacheDir()
    const path = `${dir.replace(/\/+$/, '')}/${name}`
    await core.fs.writeFile(path, bytes)
    return `nuxy-ext://cache/${EXT_ID}/${encodeURIComponent(name)}`
  } catch {
    return null
  }
}

/** Small cache thumb for a strip; empty string when the file cannot be previewed. */
export async function buildThumbUrl(core: CoreContext, path: string): Promise<string> {
  if (detectFamily(path) !== 'image') return ''
  try {
    const st = await core.fs.stat(path)
    if (typeof st.size === 'number' && st.size > IMAGE_PREVIEW_MAX) return ''
    const bytes = await core.fs.readFileBinary(path)
    return (await writeCachePreview(core, bytes, extOf(path) || 'png')) ?? ''
  } catch {
    return ''
  }
}

async function probeMedia(
  core: CoreContext,
  path: string
): Promise<{ duration: string; codec: string; resolution: string }> {
  const empty = { duration: '', codec: '', resolution: '' }
  try {
    const which = await core.shell.exec('which', ['ffprobe'])
    if (which.code !== 0 || !which.stdout.trim()) return empty
    const { code, stdout } = await runSpawn(
      core.shell,
      which.stdout.trim(),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path],
      8000
    )
    if (code !== 0 || !stdout.trim()) return empty
    const data = JSON.parse(stdout) as {
      format?: { duration?: string }
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>
    }
    const durationSec = Number(data.format?.duration)
    const video = data.streams?.find((s) => s.codec_type === 'video')
    const audio = data.streams?.find((s) => s.codec_type === 'audio')
    const codec = video?.codec_name || audio?.codec_name || ''
    const resolution = video?.width && video?.height ? `${video.width} × ${video.height}` : ''
    return {
      duration: formatDuration(durationSec),
      codec,
      resolution,
    }
  } catch {
    return empty
  }
}

async function pdfThumb(core: CoreContext, path: string): Promise<string | null> {
  try {
    const which = await core.shell.exec('which', ['pdftoppm'])
    if (which.code !== 0 || !which.stdout.trim()) return null
    const dir = await core.fs.mkdtemp('nuxy-fc-prev-')
    const prefix = `${dir}/page`
    const { code } = await runSpawn(
      core.shell,
      which.stdout.trim(),
      ['-png', '-singlefile', '-f', '1', '-l', '1', '-scale-to', '720', path, prefix],
      10000
    )
    const out = `${prefix}.png`
    if (code !== 0 || !(await core.fs.fileExists(out))) return null
    const bytes = await core.fs.readFileBinary(out)
    return writeCachePreview(core, bytes, 'png')
  } catch {
    return null
  }
}

/** Build a right-panel preview for an absolute path. */
export async function buildPreview(core: CoreContext, path: string): Promise<FilePreview> {
  const family = detectFamily(path)
  const name = basenameOf(path)
  const ext = extOf(path)
  let size: number | null = null
  try {
    const st = await core.fs.stat(path)
    size = typeof st.size === 'number' ? st.size : null
  } catch {
    return { kind: 'missing', name, family, ext, size: null, meta: [] }
  }

  const meta: PreviewMetaRow[] = [
    { id: 'name', labelKey: 'preview.meta.name', value: name },
    { id: 'type', labelKey: 'preview.meta.type', value: family },
    { id: 'ext', labelKey: 'preview.meta.format', value: ext ? `.${ext}` : '—' },
    { id: 'size', labelKey: 'preview.meta.size', value: formatBytes(size) || '—' },
  ]

  if (family === 'image') {
    if (size != null && size > IMAGE_PREVIEW_MAX) {
      return {
        kind: 'icon',
        name,
        family,
        ext,
        size,
        icon: 'image',
        meta,
        hintKey: 'preview.tooLarge',
      }
    }
    try {
      const bytes = await core.fs.readFileBinary(path)
      const url = await writeCachePreview(core, bytes, ext || 'png')
      if (url) {
        return {
          kind: 'image',
          name,
          family,
          ext,
          size,
          url,
          mime: IMAGE_MIME[ext] ?? 'image/png',
          meta,
        }
      }
    } catch {
      // fall through to icon
    }
    return { kind: 'icon', name, family, ext, size, icon: 'image', meta }
  }

  if (family === 'pdf') {
    const url = await pdfThumb(core, path)
    if (url) {
      return { kind: 'image', name, family, ext, size, url, mime: 'image/png', meta }
    }
    return {
      kind: 'icon',
      name,
      family,
      ext,
      size,
      icon: 'file',
      meta,
      hintKey: 'preview.pdfNeedsPoppler',
    }
  }

  if (family === 'audio' || family === 'video') {
    const probe = await probeMedia(core, path)
    if (probe.duration)
      meta.push({ id: 'duration', labelKey: 'preview.meta.duration', value: probe.duration })
    if (probe.codec) meta.push({ id: 'codec', labelKey: 'preview.meta.codec', value: probe.codec })
    if (probe.resolution) {
      meta.push({ id: 'res', labelKey: 'preview.meta.resolution', value: probe.resolution })
    }
    return {
      kind: 'icon',
      name,
      family,
      ext,
      size,
      icon: family === 'audio' ? 'music' : 'video',
      meta,
    }
  }

  if (family === 'text') {
    try {
      const bytes = await core.fs.readFileBinary(path)
      const slice = bytes.slice(0, TEXT_PREVIEW_BYTES)
      const text = new TextDecoder('utf-8', { fatal: false }).decode(slice)
      const truncated = bytes.length > TEXT_PREVIEW_BYTES
      return { kind: 'text', name, family, ext, size, text, truncated, meta }
    } catch {
      return { kind: 'icon', name, family, ext, size, icon: 'file', meta }
    }
  }

  return { kind: 'icon', name, family, ext, size, icon: 'file', meta }
}

/** Map preview meta into `<nuxy-properties-panel>` rows with translated labels. */
export function previewPropertyRows(
  preview: FilePreview,
  t: (key: string, vars?: Record<string, string | number>) => string
): Array<{ label: string; value: string }> {
  return preview.meta
    .filter((row) => row.value)
    .map((row) => {
      if (row.id === 'type') {
        return { label: t(row.labelKey), value: t(`family.${row.value}`) }
      }
      return { label: t(row.labelKey), value: row.value }
    })
}

/** 1-based position of the previewed page in a batch; `null` for a single file. */
export function pageCounter(
  index: number,
  total: number
): { current: number; total: number } | null {
  if (total < 2) return null
  return { current: Math.min(Math.max(index, 0), total - 1) + 1, total }
}
