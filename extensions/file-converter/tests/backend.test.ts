import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import type { ConvertResult, ResolveResult } from '../types.ts'
import manifest from '../manifest.json'
import { t } from './helpers.ts'

async function resolveClipboard(): Promise<ResolveResult> {
  return handlers.resolveClipboard() as Promise<ResolveResult>
}

async function convert(payload: unknown): Promise<ConvertResult> {
  return handlers.convert(payload) as Promise<ConvertResult>
}

let core: ReturnType<typeof createMockCore>['core']
let handlers: ReturnType<typeof createMockCore>['handlers']
let publicChannels: Set<string>
let existing: Set<string>
let written: Map<string, Uint8Array>
let whichMap: Record<string, string | null>
let spawnCode: number
let spawnCmd: string | null
let spawnArgs: string[] | null

function setup() {
  existing = new Set(['/home/user/photo.png', '/home/user/track.wav', '/home/user/doc.pdf'])
  written = new Map()
  whichMap = {
    magick: '/usr/bin/magick',
    ffmpeg: '/usr/bin/ffmpeg',
    pdftoppm: '/usr/bin/pdftoppm',
    zip: '/usr/bin/zip',
  }
  spawnCode = 0
  spawnCmd = null
  spawnArgs = null
  ;({ core, handlers, publicChannels } = createMockCore({
    clipboard: {
      readFiles: vi.fn(async () => [] as string[]),
      readText: vi.fn(async () => ''),
      readImage: vi.fn(async () => null as string | null),
      writeText: vi.fn(),
      writeFiles: vi.fn(),
      writeImage: vi.fn(),
    },
    fs: {
      fileExists: vi.fn(async (p: string) => existing.has(p)),
      writeFile: vi.fn(async (p: string, data: Uint8Array) => {
        written.set(p, data)
        existing.add(p)
      }),
      mkdtemp: vi.fn(async () => '/tmp/nuxy-fc-XXXX'),
      mkdir: vi.fn(),
      stat: vi.fn(async () => ({ size: 42, isFile: true, isDirectory: false })),
      readFileBinary: vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
      homedir: vi.fn(() => '/home/user'),
      cacheDir: vi.fn(async () => '/home/user/.cache/nuxy/ext/com.nuxy.file-converter'),
    },
    shell: {
      open: vi.fn(),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        if (cmd === 'which') {
          const bin = args[0]
          const path = whichMap[bin] ?? null
          return { code: path ? 0 : 1, stdout: path ?? '', stderr: '' }
        }
        if (cmd === 'xdg-user-dir') {
          return { code: 0, stdout: '/home/user/Downloads\n', stderr: '' }
        }
        return { code: 1, stdout: '', stderr: '' }
      }),
      spawn: vi.fn((cmd: string, args: string[]) => {
        spawnCmd = cmd
        spawnArgs = args
        // zip: `zip -j -q out.zip -- files…`
        if (cmd.includes('zip') && args[2]?.endsWith('.zip')) {
          existing.add(args[2])
        } else if (cmd.includes('pdftoppm') || args.includes('-png') || args.includes('-jpeg')) {
          const prefix = args[args.length - 1]
          const ext = args.includes('-jpeg') ? 'jpg' : 'png'
          existing.add(`${prefix}.${ext}`)
        } else {
          const out = args[args.length - 1]
          if (typeof out === 'string' && out.startsWith('/')) existing.add(out)
        }
        return {
          onData: vi.fn(),
          onClose: (h: (c: number | null) => void) => {
            queueMicrotask(() => h(spawnCode))
          },
          kill: vi.fn(),
        }
      }),
    },
  }))
  core.i18n.t = vi.fn(t)
  register(core)
}

beforeEach(() => setup())

describe('manifest', () => {
  it('declares clipboard fs shell and public IPC', () => {
    expect(manifest.id).toBe('com.nuxy.file-converter')
    expect(manifest.permissions.sort()).toEqual(['clipboard', 'fs', 'shell'])
    expect(manifest.ipc.public).toEqual(
      expect.arrayContaining(['resolveClipboard', 'preview', 'convert', 'reveal', 'copyResult'])
    )
    expect(publicChannels.has('resolveClipboard')).toBe(true)
    expect(publicChannels.has('convert')).toBe(true)
  })
})

describe('resolveClipboard', () => {
  it('prefers file-manager paths from readFiles', async () => {
    vi.mocked(core.clipboard.readFiles).mockResolvedValue(['/missing', '/home/user/photo.png'])
    const res = await resolveClipboard()
    expect(res.status).toBe('ok')
    expect(res.input?.path).toBe('/home/user/photo.png')
    expect(res.input?.family).toBe('image')
    expect(res.input?.targets.some((row) => row.id === 'webp')).toBe(true)
    expect(res.preview?.kind).toBe('image')
  })

  it('loads multiple images as a batch with zip, combine, and each targets', async () => {
    existing.add('/home/user/a.png')
    existing.add('/home/user/b.png')
    vi.mocked(core.clipboard.readFiles).mockResolvedValue(['/home/user/a.png', '/home/user/b.png'])
    const res = await resolveClipboard()
    expect(res.status).toBe('ok')
    expect(res.input?.paths).toEqual(['/home/user/a.png', '/home/user/b.png'])
    const ids = res.input?.targets.map((row) => row.id) ?? []
    expect(ids).toContain('zip')
    expect(ids).toContain('pdf')
    expect(ids).toContain('each-webp')
  })

  it('parses an absolute path from text', async () => {
    vi.mocked(core.clipboard.readText).mockResolvedValue('/home/user/track.wav')
    const res = await resolveClipboard()
    expect(res.status).toBe('ok')
    expect(res.input?.path).toBe('/home/user/track.wav')
    expect(res.input?.family).toBe('audio')
  })

  it('returns missing-file for a non-existent path', async () => {
    vi.mocked(core.clipboard.readText).mockResolvedValue('/no/such/file.png')
    const res = await resolveClipboard()
    expect(res.status).toBe('missing-file')
  })

  it('writes a clipboard image into a temp PNG', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
    vi.mocked(core.clipboard.readImage).mockResolvedValue(`data:image/png;base64,${png}`)
    const res = await resolveClipboard()
    expect(res.status).toBe('ok')
    expect(res.input?.path).toBe('/tmp/nuxy-fc-XXXX/clipboard.png')
    expect(res.input?.fromClipboardImage).toBe(true)
    expect(written.has('/tmp/nuxy-fc-XXXX/clipboard.png')).toBe(true)
  })

  it('returns empty when clipboard has nothing usable', async () => {
    const res = await resolveClipboard()
    expect(res.status).toBe('empty')
  })
})

describe('convert', () => {
  it('spawns magick for image conversion', async () => {
    const res = await convert({ path: '/home/user/photo.png', targetId: 'webp' })
    expect(res.status).toBe('ok')
    expect(spawnCmd).toBe('/usr/bin/magick')
    expect(spawnArgs?.[0]).toBe('/home/user/photo.png')
    expect(res.outputPath).toBe('/home/user/photo.webp')
  })

  it('spawns ffmpeg for audio conversion', async () => {
    const res = await convert({ path: '/home/user/track.wav', targetId: 'mp3' })
    expect(res.status).toBe('ok')
    expect(spawnCmd).toBe('/usr/bin/ffmpeg')
    expect(spawnArgs).toContain('libmp3lame')
    expect(res.outputPath).toBe('/home/user/track.mp3')
  })

  it('spawns pdftoppm for PDF → PNG', async () => {
    const res = await convert({ path: '/home/user/doc.pdf', targetId: 'png' })
    expect(res.status).toBe('ok')
    expect(spawnCmd).toBe('/usr/bin/pdftoppm')
    expect(spawnArgs).toContain('-png')
    expect(res.outputPath).toBe('/home/user/doc.png')
  })

  it('reports missing binary with packages', async () => {
    whichMap = {}
    clearCacheViaReregister()
    const res = await convert({ path: '/home/user/photo.png', targetId: 'webp' })
    expect(res.status).toBe('missing')
    expect(res.missing).toEqual({ program: 'magick', packages: ['imagemagick'] })
  })

  it('writes clipboard images under Downloads', async () => {
    existing.add('/tmp/nuxy-fc-XXXX/clipboard.png')
    const res = await convert({
      path: '/tmp/nuxy-fc-XXXX/clipboard.png',
      targetId: 'jpeg',
      fromClipboardImage: true,
    })
    expect(res.status).toBe('ok')
    expect(res.outputPath).toBe('/home/user/Downloads/clipboard.jpg')
  })

  it('combines many PNGs into one PDF via magick', async () => {
    existing.add('/home/user/a.png')
    existing.add('/home/user/b.png')
    const res = await convert({
      path: '/home/user/a.png',
      paths: ['/home/user/a.png', '/home/user/b.png'],
      targetId: 'pdf',
    })
    expect(res.status).toBe('ok')
    expect(res.outputPath).toBe('/home/user/images.pdf')
    // Preview may also spawn pdftoppm for the PDF thumb — assert magick was used to write.
    expect(core.shell.spawn).toHaveBeenCalledWith('/usr/bin/magick', [
      '/home/user/a.png',
      '/home/user/b.png',
      '/home/user/images.pdf',
    ])
  })

  it('zips many files', async () => {
    whichMap.zip = '/usr/bin/zip'
    existing.add('/home/user/a.png')
    existing.add('/home/user/notes.txt')
    const res = await convert({
      path: '/home/user/a.png',
      paths: ['/home/user/a.png', '/home/user/notes.txt'],
      targetId: 'zip',
    })
    expect(res.status).toBe('ok')
    expect(res.outputPath).toBe('/home/user/archive.zip')
    expect(core.shell.spawn).toHaveBeenCalledWith('/usr/bin/zip', [
      '-j',
      '-q',
      '/home/user/archive.zip',
      '--',
      '/home/user/a.png',
      '/home/user/notes.txt',
    ])
  })

  it('converts each image N→N', async () => {
    existing.add('/home/user/a.png')
    existing.add('/home/user/b.png')
    const res = await convert({
      path: '/home/user/a.png',
      paths: ['/home/user/a.png', '/home/user/b.png'],
      targetId: 'each-webp',
    })
    expect(res.status).toBe('ok')
    expect(res.outputPaths).toEqual(['/home/user/a.webp', '/home/user/b.webp'])
    expect(core.shell.spawn).toHaveBeenCalledWith('/usr/bin/magick', [
      '/home/user/a.png',
      '/home/user/a.webp',
    ])
    expect(core.shell.spawn).toHaveBeenCalledWith('/usr/bin/magick', [
      '/home/user/b.png',
      '/home/user/b.webp',
    ])
  })
})

function clearCacheViaReregister() {
  register(core)
}

describe('reveal / copyResult', () => {
  it('opens the parent directory', async () => {
    const res = await handlers.reveal({ path: '/home/user/photo.webp' })
    expect(res).toEqual({ ok: true })
    expect(core.shell.open).toHaveBeenCalledWith('/home/user')
  })

  it('copies path / files / image', async () => {
    expect(await handlers.copyResult({ path: '/home/user/photo.png', mode: 'path' })).toEqual({
      ok: true,
    })
    expect(core.clipboard.writeText).toHaveBeenCalledWith('/home/user/photo.png')

    expect(await handlers.copyResult({ path: '/home/user/photo.png', mode: 'files' })).toEqual({
      ok: true,
    })
    expect(core.clipboard.writeFiles).toHaveBeenCalledWith(['/home/user/photo.png'])

    expect(await handlers.copyResult({ path: '/home/user/photo.png', mode: 'image' })).toEqual({
      ok: true,
    })
    expect(core.clipboard.writeImage).toHaveBeenCalledWith(
      expect.stringMatching(/^data:image\/png;base64,/)
    )
  })
})
