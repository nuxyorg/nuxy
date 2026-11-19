import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  buildPreview,
  detectLanguage,
  IMAGE_MAX_BYTES,
  IMAGE_FORCE_MAX_BYTES,
  TEXT_MAX_BYTES,
  TEXT_PREVIEW_BYTES,
  DIR_PREVIEW_ENTRIES,
  PDF_RENDER_TIMEOUT_MS,
  type PreviewFs,
  type PreviewShell,
} from '../preview.ts'

const enc = new TextEncoder()

function makeFs(overrides: Partial<PreviewFs> = {}): PreviewFs {
  return {
    stat: vi.fn().mockResolvedValue({ isDir: false, size: 10, mtimeMs: 1000 }),
    readFileBinary: vi.fn().mockResolvedValue(enc.encode('hello')),
    readDir: vi.fn().mockResolvedValue([]),
    mkdtemp: vi.fn().mockResolvedValue('/tmp/angrysearch-pdf-abc'),
    rm: vi.fn().mockResolvedValue(undefined),
    rmdir: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

describe('detectLanguage', () => {
  it('maps common extensions to highlighter languages', () => {
    expect(detectLanguage('/a/b.ts')).toBe('ts')
    expect(detectLanguage('/a/b.tsx')).toBe('ts')
    expect(detectLanguage('/a/b.mjs')).toBe('js')
    expect(detectLanguage('/a/b.py')).toBe('python')
    expect(detectLanguage('/a/b.rs')).toBe('rust')
    expect(detectLanguage('/a/b.zsh')).toBe('zsh')
    expect(detectLanguage('/a/b.hpp')).toBe('cpp')
    expect(detectLanguage('/a/B.JSON')).toBe('json')
  })

  it('falls back to text for unknown or missing extensions', () => {
    expect(detectLanguage('/a/README')).toBe('text')
    expect(detectLanguage('/a/notes.txt')).toBe('text')
    expect(detectLanguage('/a/.bashrc')).toBe('text')
  })
})

describe('buildPreview', () => {
  it('returns missing when stat fails', async () => {
    const fs = makeFs({ stat: vi.fn().mockRejectedValue(new Error('ENOENT')) })
    const p = await buildPreview(fs, '/gone.txt')
    expect(p).toEqual({ path: '/gone.txt', kind: 'missing' })
  })

  it('returns an image data URL with the right mime type', async () => {
    const bytes = new Uint8Array([255, 255, 255])
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size: 3, mtimeMs: 5 }),
      readFileBinary: vi.fn().mockResolvedValue(bytes),
    })
    const p = await buildPreview(fs, '/pics/cat.PNG')
    expect(p).toEqual({
      path: '/pics/cat.PNG',
      kind: 'image',
      size: 3,
      mtimeMs: 5,
      dataUrl: 'data:image/png;base64,////',
    })
  })

  it('uses image/svg+xml for svg files', async () => {
    const p = await buildPreview(makeFs(), '/x/logo.svg')
    expect(p.kind).toBe('image')
    expect(p.kind === 'image' && p.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
  })

  it('does not read images over the size cap', async () => {
    const readFileBinary = vi.fn()
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size: IMAGE_MAX_BYTES + 1, mtimeMs: 0 }),
      readFileBinary,
    })
    const p = await buildPreview(fs, '/big.jpg')
    expect(p).toMatchObject({ kind: 'none', reason: 'tooLarge', size: IMAGE_MAX_BYTES + 1 })
    expect(readFileBinary).not.toHaveBeenCalled()
  })

  it('returns text content with a detected language', async () => {
    const fs = makeFs({ readFileBinary: vi.fn().mockResolvedValue(enc.encode('const a = 1\n')) })
    const p = await buildPreview(fs, '/src/a.ts')
    expect(p).toEqual({
      path: '/src/a.ts',
      kind: 'text',
      size: 10,
      mtimeMs: 1000,
      text: 'const a = 1\n',
      truncated: false,
      language: 'ts',
    })
  })

  it('truncates long text to the preview byte budget', async () => {
    const body = 'a'.repeat(TEXT_PREVIEW_BYTES + 100)
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size: body.length, mtimeMs: 0 }),
      readFileBinary: vi.fn().mockResolvedValue(enc.encode(body)),
    })
    const p = await buildPreview(fs, '/log.txt')
    expect(p.kind).toBe('text')
    if (p.kind !== 'text') return
    expect(p.text.length).toBe(TEXT_PREVIEW_BYTES)
    expect(p.truncated).toBe(true)
  })

  it('drops a multi-byte character split at the truncation boundary', async () => {
    const body = 'a'.repeat(TEXT_PREVIEW_BYTES - 1) + 'ğ' + 'b'
    const fs = makeFs({ readFileBinary: vi.fn().mockResolvedValue(enc.encode(body)) })
    const p = await buildPreview(fs, '/x.txt')
    if (p.kind !== 'text') throw new Error('expected text')
    expect(p.text).toBe('a'.repeat(TEXT_PREVIEW_BYTES - 1))
    expect(p.text.includes('�')).toBe(false)
  })

  it('treats files with NUL bytes as binary', async () => {
    const fs = makeFs({ readFileBinary: vi.fn().mockResolvedValue(new Uint8Array([65, 0, 66])) })
    const p = await buildPreview(fs, '/bin/thing')
    expect(p).toMatchObject({ kind: 'none', reason: 'binary' })
  })

  it('does not read non-image files over the text cap', async () => {
    const readFileBinary = vi.fn()
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size: TEXT_MAX_BYTES + 1, mtimeMs: 0 }),
      readFileBinary,
    })
    const p = await buildPreview(fs, '/huge.log')
    expect(p).toMatchObject({ kind: 'none', reason: 'tooLarge' })
    expect(readFileBinary).not.toHaveBeenCalled()
  })

  it('skips known binary formats without reading them', async () => {
    const readFileBinary = vi.fn()
    const p = await buildPreview(makeFs({ readFileBinary }), '/v/movie.mkv')
    expect(p).toMatchObject({ kind: 'none', reason: 'unsupported' })
    expect(readFileBinary).not.toHaveBeenCalled()
  })

  it('reports unreadable files', async () => {
    const fs = makeFs({ readFileBinary: vi.fn().mockRejectedValue(new Error('EACCES')) })
    const p = await buildPreview(fs, '/root/secret.txt')
    expect(p).toMatchObject({ kind: 'none', reason: 'unreadable' })
  })

  it('lists directory entries, folders first then by name, capped', async () => {
    const entries = [
      { name: 'b.txt', isDir: false },
      { name: 'Zeta', isDir: true },
      { name: 'a.txt', isDir: false },
      { name: 'alpha', isDir: true },
      ...Array.from({ length: DIR_PREVIEW_ENTRIES }, (_, i) => ({
        name: `z${String(i).padStart(3, '0')}`,
        isDir: false,
      })),
    ]
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: true, size: 4096, mtimeMs: 7 }),
      readDir: vi.fn().mockResolvedValue(entries),
    })
    const p = await buildPreview(fs, '/home/x')
    if (p.kind !== 'dir') throw new Error('expected dir')
    expect(p.total).toBe(entries.length)
    expect(p.entries).toHaveLength(DIR_PREVIEW_ENTRIES)
    expect(p.entries.slice(0, 4)).toEqual([
      { name: 'alpha', isDir: true },
      { name: 'Zeta', isDir: true },
      { name: 'a.txt', isDir: false },
      { name: 'b.txt', isDir: false },
    ])
  })

  it('reports unreadable directories', async () => {
    const fs = makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: true, size: 0, mtimeMs: 0 }),
      readDir: vi.fn().mockRejectedValue(new Error('EACCES')),
    })
    const p = await buildPreview(fs, '/root')
    expect(p).toMatchObject({ kind: 'none', reason: 'unreadable', isDir: true })
  })
})

interface FakeProc {
  stdout?: string
  code?: number | null
  /** Never closes on its own (simulates a hung process). */
  hang?: boolean
}

function makeShell(processes: Record<string, FakeProc>): PreviewShell & {
  spawn: ReturnType<typeof vi.fn>
  kills: string[]
} {
  const kills: string[] = []
  const spawn = vi.fn((cmd: string) => {
    const proc = processes[cmd] ?? { code: 1 }
    let onClose: ((code: number | null) => void) | null = null
    let onData: ((chunk: string) => void) | null = null
    queueMicrotask(() => {
      if (proc.hang) return
      if (proc.stdout) onData?.(proc.stdout)
      onClose?.(proc.code ?? 0)
    })
    return {
      onData: (h: (chunk: string) => void) => (onData = h),
      onClose: (h: (code: number | null) => void) => (onClose = h),
      kill: () => {
        kills.push(cmd)
        onClose?.(null)
      },
    }
  })
  return { spawn, kills } as never
}

describe('buildPreview — forcing large images', () => {
  function sized(size: number, readFileBinary = vi.fn().mockResolvedValue(new Uint8Array([0]))) {
    return makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size, mtimeMs: 0 }),
      readFileBinary,
    })
  }

  it('marks an image over the normal cap as forceable', async () => {
    const p = await buildPreview(sized(IMAGE_MAX_BYTES + 1), '/a/anim.gif')
    expect(p).toMatchObject({ kind: 'none', reason: 'tooLarge', forceable: true })
  })

  it('loads a forceable image when forced', async () => {
    const p = await buildPreview(sized(IMAGE_MAX_BYTES + 1), '/a/anim.gif', { force: true })
    expect(p).toMatchObject({ kind: 'image', dataUrl: 'data:image/gif;base64,AA==' })
  })

  it('never reads images over the hard cap, even when forced', async () => {
    const readFileBinary = vi.fn()
    const fs = sized(IMAGE_FORCE_MAX_BYTES + 1, readFileBinary)
    expect(await buildPreview(fs, '/a/huge.gif')).toMatchObject({
      kind: 'none',
      reason: 'tooLarge',
      forceable: false,
    })
    expect(await buildPreview(fs, '/a/huge.gif', { force: true })).toMatchObject({
      kind: 'none',
      reason: 'tooLarge',
    })
    expect(readFileBinary).not.toHaveBeenCalled()
  })

  it('does not mark large text files as forceable', async () => {
    const p = await buildPreview(sized(TEXT_MAX_BYTES + 1), '/a/huge.log')
    expect(p).toMatchObject({ kind: 'none', reason: 'tooLarge', forceable: false })
  })
})

describe('buildPreview — PDF', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const png = new Uint8Array([255, 255, 255])

  function pdfFs(overrides: Partial<PreviewFs> = {}): PreviewFs {
    return makeFs({
      stat: vi.fn().mockResolvedValue({ isDir: false, size: 5000, mtimeMs: 3 }),
      readFileBinary: vi.fn().mockResolvedValue(png),
      ...overrides,
    })
  }

  it('is unsupported without a shell', async () => {
    const p = await buildPreview(pdfFs(), '/d/a.pdf')
    expect(p).toMatchObject({ kind: 'none', reason: 'unsupported' })
  })

  it('renders the first page with pdftoppm and reads the page count from pdfinfo', async () => {
    const fs = pdfFs()
    const shell = makeShell({
      pdftoppm: { code: 0 },
      pdfinfo: { code: 0, stdout: 'Title:  x\nPages:          12\nEncrypted: no\n' },
    })
    const p = await buildPreview(fs, '/d/a.pdf', { shell })
    expect(p).toEqual({
      path: '/d/a.pdf',
      kind: 'pdf',
      size: 5000,
      mtimeMs: 3,
      dataUrl: 'data:image/png;base64,////',
      pages: 12,
    })
    const [cmd, args] = shell.spawn.mock.calls.find((c) => c[0] === 'pdftoppm')!
    expect(cmd).toBe('pdftoppm')
    expect(args).toEqual(expect.arrayContaining(['-png', '-singlefile', '-f', '1', '-l', '1']))
    expect(args.slice(-2)).toEqual(['/d/a.pdf', '/tmp/angrysearch-pdf-abc/page'])
    expect(fs.readFileBinary).toHaveBeenCalledWith('/tmp/angrysearch-pdf-abc/page.png')
  })

  it('removes the temporary directory afterwards', async () => {
    const fs = pdfFs()
    await buildPreview(fs, '/d/a.pdf', { shell: makeShell({ pdftoppm: { code: 0 } }) })
    expect(fs.rm).toHaveBeenCalledWith('/tmp/angrysearch-pdf-abc/page.png')
    expect(fs.rmdir).toHaveBeenCalledWith('/tmp/angrysearch-pdf-abc')
  })

  it('still previews when pdfinfo fails, without a page count', async () => {
    const p = await buildPreview(pdfFs(), '/d/a.pdf', {
      shell: makeShell({ pdftoppm: { code: 0 }, pdfinfo: { code: 1 } }),
    })
    expect(p.kind).toBe('pdf')
    expect(p.kind === 'pdf' && p.pages).toBeUndefined()
  })

  it('reports pdfFailed and cleans up when pdftoppm fails or is missing', async () => {
    const fs = pdfFs({ readFileBinary: vi.fn().mockRejectedValue(new Error('ENOENT')) })
    const p = await buildPreview(fs, '/d/a.pdf', { shell: makeShell({ pdftoppm: { code: 1 } }) })
    expect(p).toMatchObject({ kind: 'none', reason: 'pdfFailed', size: 5000 })
    expect(fs.rmdir).toHaveBeenCalledWith('/tmp/angrysearch-pdf-abc')
  })

  it('kills a hung pdftoppm after the timeout', async () => {
    vi.useFakeTimers()
    const shell = makeShell({ pdftoppm: { hang: true }, pdfinfo: { code: 0, stdout: 'Pages: 1' } })
    const pending = buildPreview(pdfFs(), '/d/a.pdf', { shell })
    await vi.advanceTimersByTimeAsync(PDF_RENDER_TIMEOUT_MS)
    const p = await pending
    expect(shell.kills).toContain('pdftoppm')
    expect(p).toMatchObject({ kind: 'none', reason: 'pdfFailed' })
  })
})
