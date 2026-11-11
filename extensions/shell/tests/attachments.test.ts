// cspell:words AQID
import { describe, it, expect, vi } from 'vitest'
import type { QueryAttachment } from '@nuxyorg/core'
import {
  acceptsAttachments,
  attachmentLabel,
  attachmentThumbUrl,
  blobToDataUrl,
  imagePathFromQuery,
  resolveDropAttachment,
  resolvePasteAttachment,
  type DataTransferLike,
} from '../utils/attachments.ts'
import type { Provider } from '../types.ts'

const att = (over: Partial<QueryAttachment> = {}): QueryAttachment => ({
  kind: 'image',
  path: '/home/u/.cache/nuxy/attachments/' + 'a'.repeat(40) + '.png',
  mime: 'image/png',
  width: 640,
  height: 480,
  size: 1234,
  sha1: 'a'.repeat(40),
  ...over,
})

function file(type: string, name = 'x'): File {
  return { type, name, size: 10 } as unknown as File
}

function dt(opts: {
  items?: Array<{ kind: string; type: string; file?: File | null }>
  files?: File[]
  data?: Record<string, string>
}): DataTransferLike {
  return {
    items: (opts.items ?? []).map((i) => ({
      kind: i.kind,
      type: i.type,
      getAsFile: () => i.file ?? null,
    })),
    files: opts.files ?? [],
    getData: (type: string) => opts.data?.[type] ?? '',
  }
}

describe('resolvePasteAttachment (priority order)', () => {
  it('1. takes an image item from clipboardData.items first', () => {
    const img = file('image/png')
    const other = file('image/jpeg')
    const res = resolvePasteAttachment(
      dt({
        items: [{ kind: 'file', type: 'image/png', file: img }],
        files: [other],
        data: { 'text/uri-list': 'file:///tmp/a.png', 'text/plain': 'hello' },
      })
    )
    expect(res).toEqual({ file: img })
  })

  it('ignores non-image and SVG items', () => {
    const res = resolvePasteAttachment(
      dt({
        items: [
          { kind: 'string', type: 'text/plain' },
          { kind: 'file', type: 'image/svg+xml', file: file('image/svg+xml') },
        ],
        data: { 'text/plain': 'hello' },
      })
    )
    expect(res).toBeNull()
  })

  it('2. falls back to an image in files', () => {
    const img = file('image/webp')
    expect(resolvePasteAttachment(dt({ files: [file('text/plain'), img] }))).toEqual({ file: img })
  })

  it('3. falls back to an image file in text/uri-list (copied in a file manager)', () => {
    const res = resolvePasteAttachment(
      dt({
        data: {
          'text/uri-list': '# comment\nfile:///home/u/Pictures/My%20Shot.PNG\n',
          'text/plain': '/home/u/Pictures/My Shot.PNG',
        },
      })
    )
    expect(res).toEqual({ path: '/home/u/Pictures/My Shot.PNG' })
  })

  it('ignores uri-list entries that are not image files', () => {
    const res = resolvePasteAttachment(
      dt({ data: { 'text/uri-list': 'file:///home/u/doc.pdf', 'text/plain': 'doc.pdf' } })
    )
    expect(res).toBeNull()
  })

  it('4. asks the kernel clipboard when the paste carries no text', () => {
    expect(resolvePasteAttachment(dt({}))).toEqual({ clipboard: true })
  })

  it('returns null for a plain text paste', () => {
    expect(resolvePasteAttachment(dt({ data: { 'text/plain': 'hello' } }))).toBeNull()
  })
})

describe('resolveDropAttachment', () => {
  it('takes a dropped image file', () => {
    const img = file('image/png')
    expect(resolveDropAttachment(dt({ files: [img] }))).toEqual({ file: img })
  })

  it('takes a dropped image URI', () => {
    expect(resolveDropAttachment(dt({ data: { 'text/uri-list': 'file:///tmp/a.jpg' } }))).toEqual({
      path: '/tmp/a.jpg',
    })
  })

  it('never falls back to the clipboard', () => {
    expect(resolveDropAttachment(dt({}))).toBeNull()
  })
})

describe('imagePathFromQuery', () => {
  it('returns typed image paths', () => {
    expect(imagePathFromQuery('~/Pictures/cat.jpg')).toBe('~/Pictures/cat.jpg')
    expect(imagePathFromQuery('  /tmp/x.png ')).toBe('/tmp/x.png')
  })

  it('ignores non-image paths, SVGs and plain text', () => {
    expect(imagePathFromQuery('/tmp/x.pdf')).toBeNull()
    expect(imagePathFromQuery('/tmp/x.svg')).toBeNull()
    expect(imagePathFromQuery('cat.png')).toBeNull()
    expect(imagePathFromQuery('')).toBeNull()
  })
})

describe('acceptsAttachments', () => {
  const provider = (accepts?: string[]): Provider =>
    ({
      id: 'p',
      manifest: { id: 'p', name: 'p', version: '1', type: 'provider', providerAccepts: accepts },
    }) as unknown as Provider

  it('requires every attachment kind to be accepted', () => {
    expect(acceptsAttachments(provider(['image']), [att()])).toBe(true)
    expect(acceptsAttachments(provider(), [att()])).toBe(false)
    expect(acceptsAttachments(provider([]), [att()])).toBe(false)
  })

  it('is false when there are no attachments', () => {
    expect(acceptsAttachments(provider(['image']), [])).toBe(false)
  })
})

describe('attachment display helpers', () => {
  it('builds the nuxy-ext thumbnail URL from the stored file name', () => {
    expect(attachmentThumbUrl(att())).toBe(`nuxy-ext://attachments/${'a'.repeat(40)}.png`)
  })

  it('labels with the dimensions', () => {
    expect(attachmentLabel(att())).toBe('640×480')
  })
})

describe('blobToDataUrl', () => {
  it('encodes blob bytes as a base64 data URL', async () => {
    const blob = {
      type: 'image/png',
      arrayBuffer: vi.fn(async () => new Uint8Array([1, 2, 3, 250]).buffer),
    } as unknown as Blob
    expect(await blobToDataUrl(blob)).toBe('data:image/png;base64,AQID+g==')
  })
})

describe('syncToolAttachments', () => {
  it('sets attachments on the tool host and its mounted tool element', async () => {
    const { syncToolAttachments } = await import('../utils/attachments.ts')
    const toolEl: { attachments?: QueryAttachment[] } = {}
    const host = { firstElementChild: toolEl } as unknown as HTMLElement & {
      attachments?: QueryAttachment[]
    }
    const list = [att()]
    syncToolAttachments(host, list)
    expect(host.attachments).toBe(list)
    expect(toolEl.attachments).toBe(list)
  })

  it('tolerates a host whose tool has not mounted yet', async () => {
    const { syncToolAttachments } = await import('../utils/attachments.ts')
    const host = { firstElementChild: null } as unknown as HTMLElement
    expect(() => syncToolAttachments(host, [])).not.toThrow()
    expect(() => syncToolAttachments(null, [])).not.toThrow()
  })
})
