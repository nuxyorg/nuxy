import { describe, it, expect } from 'vitest'
import { formatBytes, previewRows, unavailableMessage, fileTypeLabel } from '../preview-panel.ts'
import type { AngrysearchItem, FilePreview } from '../types.ts'

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key

const file: AngrysearchItem = {
  id: 'angry-/home/u/notes.md',
  title: 'notes.md',
  subtitle: '/home/u/notes.md',
  value: '/home/u/notes.md',
  isDir: false,
}

const dir: AngrysearchItem = {
  id: 'angry-/home/u/pics',
  title: 'pics',
  subtitle: '/home/u/pics',
  value: '/home/u/pics',
  isDir: true,
}

describe('formatBytes', () => {
  it('formats with binary units', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB')
    expect(formatBytes(3.25 * 1024 ** 3)).toBe('3.3 GB')
  })
})

describe('fileTypeLabel', () => {
  it('uses the folder label for directories', () => {
    expect(fileTypeLabel(dir, t)).toBe('preview.type.folder')
  })
  it('uses the extension in upper case for files', () => {
    expect(fileTypeLabel(file, t)).toBe('MD')
  })
  it('falls back to a generic file label without an extension', () => {
    expect(fileTypeLabel({ ...file, title: 'Makefile' }, t)).toBe('preview.type.file')
    expect(fileTypeLabel({ ...file, title: '.bashrc' }, t)).toBe('preview.type.file')
  })
})

describe('previewRows', () => {
  it('shows name, location and type before the preview has loaded', () => {
    expect(previewRows(file, null, t)).toEqual([
      { label: 'preview.props.name', value: 'notes.md' },
      { label: 'preview.props.location', value: '/home/u' },
      { label: 'preview.props.type', value: 'MD' },
    ])
  })

  it('uses / as the location of top-level entries', () => {
    const rows = previewRows({ ...dir, title: 'etc', value: '/etc' }, null, t)
    expect(rows[1]).toEqual({ label: 'preview.props.location', value: '/' })
  })

  it('adds size and modified time for files', () => {
    const preview: FilePreview = {
      path: file.value,
      kind: 'text',
      size: 2048,
      mtimeMs: 0,
      text: '',
      truncated: false,
      language: 'markdown',
    }
    const rows = previewRows(file, preview, t)
    expect(rows).toContainEqual({ label: 'preview.props.size', value: '2 KB' })
    expect(rows.map((r) => r.label)).toContain('preview.props.modified')
  })

  it('shows the item count instead of the size for folders', () => {
    const preview: FilePreview = {
      path: dir.value,
      kind: 'dir',
      size: 4096,
      mtimeMs: 0,
      entries: [],
      total: 12,
    }
    const rows = previewRows(dir, preview, t)
    expect(rows).toContainEqual({
      label: 'preview.props.contents',
      value: 'preview.itemCount{"count":12}',
    })
    expect(rows.map((r) => r.label)).not.toContain('preview.props.size')
  })

  it('adds the page count for PDFs when known', () => {
    const pdf = { ...file, title: 'a.pdf', value: '/home/u/a.pdf' }
    const base = { path: pdf.value, size: 1, mtimeMs: 0, dataUrl: 'data:' }
    expect(previewRows(pdf, { ...base, kind: 'pdf', pages: 3 }, t)).toContainEqual({
      label: 'preview.props.pages',
      value: '3',
    })
    expect(previewRows(pdf, { ...base, kind: 'pdf' }, t).map((r) => r.label)).not.toContain(
      'preview.props.pages'
    )
  })

  it('omits size and modified for missing files', () => {
    const rows = previewRows(file, { path: file.value, kind: 'missing' }, t)
    expect(rows.map((r) => r.label)).toEqual([
      'preview.props.name',
      'preview.props.location',
      'preview.props.type',
    ])
  })
})

describe('unavailableMessage', () => {
  it('maps each reason to a message', () => {
    const base = { path: '/x', size: 1, mtimeMs: 0, isDir: false, forceable: false } as const
    expect(unavailableMessage({ ...base, kind: 'none', reason: 'binary' }, t)).toBe(
      'preview.unavailable.binary'
    )
    expect(unavailableMessage({ ...base, kind: 'none', reason: 'tooLarge' }, t)).toBe(
      'preview.unavailable.tooLarge'
    )
    expect(unavailableMessage({ path: '/x', kind: 'missing' }, t)).toBe(
      'preview.unavailable.missing'
    )
  })

  it('points to "preview anyway" when the preview can be forced', () => {
    const p = { path: '/x', size: 1, mtimeMs: 0, isDir: false, forceable: true } as const
    expect(unavailableMessage({ ...p, kind: 'none', reason: 'tooLarge' }, t)).toBe(
      'preview.unavailable.tooLargeForceable'
    )
  })

  it('returns null for previews that render content', () => {
    expect(
      unavailableMessage({ path: '/x', kind: 'image', size: 1, mtimeMs: 0, dataUrl: 'data:' }, t)
    ).toBeNull()
  })
})
