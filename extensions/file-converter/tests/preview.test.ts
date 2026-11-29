import { describe, it, expect, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { buildPreview, pageCounter, previewPropertyRows } from '../utils/preview.ts'

describe('buildPreview', () => {
  it('serves images from the extension cache URL', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const { core } = createMockCore({
      fs: {
        fileExists: vi.fn(async () => true),
        stat: vi.fn(async () => ({ size: bytes.length })),
        readFileBinary: vi.fn(async () => bytes),
        writeFile: vi.fn(),
        cacheDir: vi.fn(async () => '/home/user/.cache/nuxy/ext/com.nuxy.file-converter'),
      },
    })
    const preview = await buildPreview(core, '/home/user/photo.png')
    expect(preview.kind).toBe('image')
    if (preview.kind === 'image') {
      expect(preview.url).toMatch(
        /^nuxy-ext:\/\/cache\/com\.nuxy\.file-converter\/preview-\d+-\d+\.png$/
      )
    }
    expect(core.fs.writeFile).toHaveBeenCalled()
  })

  it('returns a text snippet for markdown', async () => {
    const text = '# Hello\n\nworld'
    const { core } = createMockCore({
      fs: {
        fileExists: vi.fn(async () => true),
        stat: vi.fn(async () => ({ size: text.length })),
        readFileBinary: vi.fn(async () => new TextEncoder().encode(text)),
      },
    })
    const preview = await buildPreview(core, '/home/user/notes.md')
    expect(preview.kind).toBe('text')
    if (preview.kind === 'text') {
      expect(preview.text).toContain('Hello')
      expect(preview.truncated).toBe(false)
    }
  })

  it('returns an icon preview for audio without ffprobe', async () => {
    const { core } = createMockCore({
      fs: {
        fileExists: vi.fn(async () => true),
        stat: vi.fn(async () => ({ size: 4096 })),
      },
      shell: {
        exec: vi.fn(async () => ({ code: 1, stdout: '', stderr: '' })),
      },
    })
    const preview = await buildPreview(core, '/home/user/song.mp3')
    expect(preview.kind).toBe('icon')
    if (preview.kind === 'icon') expect(preview.icon).toBe('music')
  })

  it('maps property rows with translated family', () => {
    const rows = previewPropertyRows(
      {
        kind: 'icon',
        name: 'a.mp3',
        family: 'audio',
        ext: 'mp3',
        size: 10,
        icon: 'music',
        meta: [
          { id: 'name', labelKey: 'preview.meta.name', value: 'a.mp3' },
          { id: 'type', labelKey: 'preview.meta.type', value: 'audio' },
        ],
      },
      (k) => (k === 'family.audio' ? 'Audio' : k)
    )
    expect(rows).toEqual([
      { label: 'preview.meta.name', value: 'a.mp3' },
      { label: 'preview.meta.type', value: 'Audio' },
    ])
  })
})

describe('pageCounter', () => {
  it('is 1-based "current / total" for a batch', () => {
    expect(pageCounter(0, 14)).toEqual({ current: 1, total: 14 })
    expect(pageCounter(13, 14)).toEqual({ current: 14, total: 14 })
  })

  it('is hidden for a single file', () => {
    expect(pageCounter(0, 1)).toBeNull()
    expect(pageCounter(0, 0)).toBeNull()
  })
})
