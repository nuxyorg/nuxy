import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { FilePreview, PreviewDirEntry, PreviewUnavailableReason } from './types.ts'

export type PreviewFs = Pick<
  CoreContext['fs'],
  'stat' | 'readFileBinary' | 'readDir' | 'mkdtemp' | 'rm' | 'rmdir'
>
export type PreviewShell = Pick<CoreContext['shell'], 'spawn'>

export interface PreviewOptions {
  /** Needed to render PDFs (poppler's `pdftoppm` / `pdfinfo`); without it PDFs are unsupported. */
  shell?: PreviewShell
  /** Load an image over `IMAGE_MAX_BYTES` (still capped at `IMAGE_FORCE_MAX_BYTES`). */
  force?: boolean
}

/** Images above this size are not inlined as data URLs. */
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024
/** Hard cap for "preview anyway": larger images are never read. */
export const IMAGE_FORCE_MAX_BYTES = 100 * 1024 * 1024
/** Non-image files above this size are not read at all (readFileBinary reads the whole file). */
export const TEXT_MAX_BYTES = 2 * 1024 * 1024
/** How much of a text file is shown. */
export const TEXT_PREVIEW_BYTES = 8 * 1024
/** How many directory entries are listed. */
export const DIR_PREVIEW_ENTRIES = 50
/** A PDF renderer that has not finished by then is killed. */
export const PDF_RENDER_TIMEOUT_MS = 5000
/** Longest side of the rendered first page, in pixels. */
const PDF_RENDER_SIZE = 1024
/** How many leading bytes are scanned for NUL when sniffing binary content. */
const BINARY_SNIFF_BYTES = 8 * 1024

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  svg: 'image/svg+xml',
}

/** Formats that are never text: skip reading them (they are often huge). */
const BINARY_EXTENSIONS = new Set([
  'mp4', 'mkv', 'webm', 'avi', 'mov', 'flv', 'wmv', 'm4v',
  'mp3', 'flac', 'ogg', 'opus', 'wav', 'm4a', 'aac',
  'zip', 'tar', 'gz', 'xz', 'zst', 'bz2', '7z', 'rar', 'iso', 'img',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods',
  'exe', 'dll', 'so', 'o', 'a', 'bin', 'class', 'jar', 'pyc', 'wasm',
  'ttf', 'otf', 'woff', 'woff2', 'sqlite', 'db', 'deb', 'rpm', 'appimage',
]) // prettier-ignore

const LANGUAGE_BY_EXT: Record<string, string> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'ts',
  py: 'python', sh: 'sh', bash: 'bash', zsh: 'zsh', fish: 'sh',
  rs: 'rust', go: 'go', java: 'java', c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  rb: 'ruby', php: 'php', sql: 'sql',
  json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', conf: 'ini',
  css: 'css', html: 'html', xml: 'xml', md: 'markdown',
} // prettier-ignore

function extensionOf(path: string): string {
  const name = path.split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  // No extension, or a dotfile like `.bashrc`.
  if (dot <= 0) return ''
  return name.slice(dot + 1).toLowerCase()
}

export function detectLanguage(path: string): string {
  return LANGUAGE_BY_EXT[extensionOf(path)] ?? 'text'
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function looksBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF_BYTES)
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true
  return false
}

/** Decodes the first `TEXT_PREVIEW_BYTES`, dropping a character split at the cut. */
function decodeHead(bytes: Uint8Array): { text: string; truncated: boolean } {
  const truncated = bytes.length > TEXT_PREVIEW_BYTES
  const head = truncated ? bytes.subarray(0, TEXT_PREVIEW_BYTES) : bytes
  // `stream: true` holds back an incomplete trailing sequence instead of emitting U+FFFD.
  const text = new TextDecoder('utf-8').decode(head, { stream: truncated })
  return { text, truncated }
}

interface RunResult {
  code: number | null
  stdout: string
}

/** Runs a process, collecting stdout; a run past `timeoutMs` is killed and reports code null. */
function run(shell: PreviewShell, cmd: string, args: string[], timeoutMs: number) {
  return new Promise<RunResult>((resolve) => {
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
    handle.onData((chunk) => (stdout += chunk))
    handle.onClose(finish)
  })
}

async function pdfPageCount(shell: PreviewShell, path: string): Promise<number | undefined> {
  const { code, stdout } = await run(shell, 'pdfinfo', [path], PDF_RENDER_TIMEOUT_MS)
  if (code !== 0) return undefined
  const match = /^Pages:\s+(\d+)/m.exec(stdout)
  return match ? Number(match[1]) : undefined
}

/**
 * Renders the first page to PNG out of process (poppler, as file managers do for
 * thumbnails), so no PDF parser or PDF JavaScript runs in Nuxy itself.
 */
async function renderPdf(
  fs: PreviewFs,
  shell: PreviewShell,
  path: string
): Promise<{ dataUrl: string; pages?: number } | null> {
  let dir: string
  try {
    dir = await fs.mkdtemp('angrysearch-pdf-')
  } catch {
    return null
  }
  const out = `${dir}/page`
  try {
    const args = ['-png', '-singlefile', '-f', '1', '-l', '1', '-scale-to', String(PDF_RENDER_SIZE)]
    const [render, pages] = await Promise.all([
      run(shell, 'pdftoppm', [...args, path, out], PDF_RENDER_TIMEOUT_MS),
      pdfPageCount(shell, path),
    ])
    if (render.code !== 0) return null
    const bytes = await fs.readFileBinary(`${out}.png`)
    const dataUrl = `data:image/png;base64,${toBase64(bytes)}`
    return pages === undefined ? { dataUrl } : { dataUrl, pages }
  } catch {
    return null
  } finally {
    await fs.rm(`${out}.png`).catch(() => {})
    await fs.rmdir(dir).catch(() => {})
  }
}

function compareEntries(a: PreviewDirEntry, b: PreviewDirEntry): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}

export async function buildPreview(
  fs: PreviewFs,
  path: string,
  options: PreviewOptions = {}
): Promise<FilePreview> {
  let stat: Awaited<ReturnType<PreviewFs['stat']>>
  try {
    stat = await fs.stat(path)
  } catch {
    return { path, kind: 'missing' }
  }
  const base = { path, size: stat.size, mtimeMs: stat.mtimeMs }

  if (stat.isDir) {
    try {
      const all = await fs.readDir(path)
      const entries = all
        .map(({ name, isDir }) => ({ name, isDir }))
        .sort(compareEntries)
        .slice(0, DIR_PREVIEW_ENTRIES)
      return { ...base, kind: 'dir', entries, total: all.length }
    } catch {
      return { ...base, kind: 'none', reason: 'unreadable', isDir: true, forceable: false }
    }
  }

  const none = (reason: PreviewUnavailableReason, forceable = false): FilePreview => ({
    ...base,
    kind: 'none',
    reason,
    isDir: false,
    forceable,
  })

  const ext = extensionOf(path)
  const mime = IMAGE_MIME[ext]
  if (mime) {
    if (stat.size > IMAGE_FORCE_MAX_BYTES) return none('tooLarge')
    if (stat.size > IMAGE_MAX_BYTES && !options.force) return none('tooLarge', true)
    try {
      const bytes = await fs.readFileBinary(path)
      return { ...base, kind: 'image', dataUrl: `data:${mime};base64,${toBase64(bytes)}` }
    } catch {
      return none('unreadable')
    }
  }

  if (ext === 'pdf') {
    if (!options.shell) return none('unsupported')
    const rendered = await renderPdf(fs, options.shell, path)
    return rendered ? { ...base, kind: 'pdf', ...rendered } : none('pdfFailed')
  }

  if (BINARY_EXTENSIONS.has(ext)) return none('unsupported')
  if (stat.size > TEXT_MAX_BYTES) return none('tooLarge')

  let bytes: Uint8Array
  try {
    bytes = await fs.readFileBinary(path)
  } catch {
    return none('unreadable')
  }
  if (looksBinary(bytes)) return none('binary')
  return { ...base, kind: 'text', ...decodeHead(bytes), language: detectLanguage(path) }
}
