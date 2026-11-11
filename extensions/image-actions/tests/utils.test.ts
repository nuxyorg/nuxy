/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
import { describe, it, expect, vi } from 'vitest'
import {
  buildTesseractArgs,
  joinParagraphs,
  ocrPackages,
  parseLangSetting,
  parseTesseractLangs,
  resolveOcrLangs,
  splitParagraphs,
} from '../utils/ocr.ts'
import { rankImageActions } from '../utils/rank.ts'
import { formatTimestamp, savePath, uniquePath } from '../utils/save.ts'
import {
  attachmentThumbUrl,
  bytesToBase64,
  isAttachmentPath,
  toDataUrl,
} from '../utils/attachment.ts'
import { LENS_HOME_URL, buildLensUploadUrl, uploadToLens } from '../utils/lens.ts'

const SHA = 'ab'.repeat(20)
const PATH = `/home/u/.cache/nuxy/attachments/${SHA}.png`

describe('ocr languages', () => {
  it('parses `tesseract --list-langs` output (captured on this machine)', () => {
    const out = 'List of available languages in "/usr/share/tessdata/" (2):\nafr\nosd\n'
    expect(parseTesseractLangs(out)).toEqual(['afr', 'osd'])
  })

  it('parses the setting, defaulting to tur+eng', () => {
    expect(parseLangSetting(null)).toEqual(['tur', 'eng'])
    expect(parseLangSetting('')).toEqual(['tur', 'eng'])
    expect(parseLangSetting(' deu + eng ')).toEqual(['deu', 'eng'])
    expect(parseLangSetting('jpn,eng')).toEqual(['jpn', 'eng'])
    expect(parseLangSetting('eng+x;y')).toEqual(['eng'])
    expect(parseLangSetting('a;b')).toEqual(['tur', 'eng'])
  })

  it('intersects wanted with installed languages, keeping the wanted order', () => {
    expect(resolveOcrLangs(['afr', 'osd'], ['tur', 'eng'])).toEqual({
      use: [],
      missing: ['tur', 'eng'],
    })
    expect(resolveOcrLangs(['eng', 'osd', 'tur'], ['tur', 'eng'])).toEqual({
      use: ['tur', 'eng'],
      missing: [],
    })
    expect(resolveOcrLangs(['eng'], ['tur', 'eng'])).toEqual({ use: ['eng'], missing: ['tur'] })
  })

  it('builds the tesseract command (positional, stdout)', () => {
    expect(buildTesseractArgs(PATH, ['tur', 'eng'])).toEqual([PATH, '-', '-l', 'tur+eng'])
  })

  it('maps missing languages to Arch packages', () => {
    expect(ocrPackages(['tur', 'eng'], false)).toEqual(['tesseract-data-tur', 'tesseract-data-eng'])
    expect(ocrPackages(['eng'], true)).toEqual(['tesseract', 'tesseract-data-eng'])
  })

  it('splits tesseract output into paragraphs', () => {
    const text = 'Hello\nworld\n\n  Second   para \n\n\n\fThird\n'
    expect(splitParagraphs(text)).toEqual(['Hello world', 'Second para', 'Third'])
    expect(splitParagraphs('  \n\f')).toEqual([])
    expect(joinParagraphs(['a', 'b'])).toBe('a\n\nb')
  })
})

describe('rankImageActions', () => {
  it('uses the default order without a keyword', () => {
    expect(rankImageActions('')).toEqual({
      order: ['ocr', 'lens', 'copy', 'save'],
      matched: null,
      rest: '',
    })
    expect(rankImageActions('what is this').order).toEqual(['ocr', 'lens', 'copy', 'save'])
  })

  it.each([
    ['ocr', 'ocr'],
    ['lens', 'lens'],
    ['kaydet', 'save'],
    ['save', 'save'],
    ['kopyala', 'copy'],
    ['copy', 'copy'],
    ['KOPY', 'copy'],
  ] as const)('%s brings %s to the top', (text, action) => {
    const ranked = rankImageActions(text)
    expect(ranked.matched).toBe(action)
    expect(ranked.order[0]).toBe(action)
    expect(new Set(ranked.order)).toEqual(new Set(['ocr', 'lens', 'copy', 'save']))
  })

  it('adds an ask action for sor/ask and keeps the question', () => {
    expect(rankImageActions('sor bu ne')).toEqual({
      order: ['ask', 'ocr', 'lens', 'copy', 'save'],
      matched: 'ask',
      rest: 'bu ne',
    })
    expect(rankImageActions('ask what is this').rest).toBe('what is this')
  })

  it('ignores one-letter words', () => {
    expect(rankImageActions('s').matched).toBeNull()
  })
})

describe('save path', () => {
  it('formats a local timestamp', () => {
    expect(formatTimestamp(new Date(2026, 10, 3, 9, 5, 7))).toBe('2026-11-03_090507')
  })

  it('builds ~/Pictures/Nuxy/<ts>.<ext>', () => {
    expect(savePath('/home/u/Pictures', new Date(2026, 0, 2, 13, 14, 15), 'png')).toBe(
      '/home/u/Pictures/Nuxy/2026-01-02_131415.png'
    )
  })

  it('appends a counter when the file exists', async () => {
    const taken = new Set(['/p/a.png', '/p/a-2.png'])
    const exists = vi.fn(async (p: string) => taken.has(p))
    expect(await uniquePath('/p/a.png', exists)).toBe('/p/a-3.png')
    expect(await uniquePath('/p/b.png', exists)).toBe('/p/b.png')
  })
})

describe('attachment helpers', () => {
  it('accepts only stored attachment paths', () => {
    expect(isAttachmentPath(PATH)).toBe(true)
    expect(isAttachmentPath(`/x/nuxy/attachments/${SHA}.jpeg`)).toBe(true)
    expect(isAttachmentPath('/etc/passwd')).toBe(false)
    expect(isAttachmentPath(`/x/nuxy/attachments/../../${SHA}.png`)).toBe(false)
    expect(isAttachmentPath(`relative/nuxy/attachments/${SHA}.png`)).toBe(false)
    expect(isAttachmentPath(`/x/nuxy/attachments/abc.png`)).toBe(false)
    expect(isAttachmentPath(undefined)).toBe(false)
  })

  it('builds the thumbnail url', () => {
    expect(attachmentThumbUrl(PATH)).toBe(`nuxy-ext://attachments/${SHA}.png`)
  })

  it('encodes bytes as base64 / data urls', () => {
    const bytes = new Uint8Array([104, 105, 255])
    expect(bytesToBase64(bytes)).toBe('aGn/')
    expect(toDataUrl(bytes, 'image/png')).toBe('data:image/png;base64,aGn/')
  })
})

describe('Google Lens upload', () => {
  const bytes = new Uint8Array([1, 2, 3])

  it('builds the upload url', () => {
    const url = new URL(buildLensUploadUrl(1700000000000, 'tr'))
    expect(url.origin + url.pathname).toBe('https://lens.google.com/v3/upload')
    expect(url.searchParams.get('hl')).toBe('tr')
    expect(url.searchParams.get('st')).toBe('1700000000000')
  })

  it('posts encoded_image as multipart and returns the redirect location', async () => {
    const fetchFn = vi.fn(async () => ({
      status: 303,
      ok: false,
      url: '',
      headers: new Headers({ location: '/search?p=abc' }),
    }))
    const url = await uploadToLens(fetchFn as unknown as typeof fetch, bytes, 'image/png', 'en')
    expect(url).toBe('https://lens.google.com/search?p=abc')
    const [target, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(target).toMatch(/^https:\/\/lens\.google\.com\/v3\/upload\?/)
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    const form = init.body as FormData
    const file = form.get('encoded_image') as File
    expect(file).toBeInstanceOf(Blob)
    expect(file.type).toBe('image/png')
  })

  it('accepts a followed redirect', async () => {
    const fetchFn = vi.fn(async () => ({
      status: 200,
      ok: true,
      url: 'https://lens.google.com/search?p=xyz',
      headers: new Headers(),
    }))
    expect(await uploadToLens(fetchFn as unknown as typeof fetch, bytes, 'image/png', 'en')).toBe(
      'https://lens.google.com/search?p=xyz'
    )
  })

  it('returns null on failure so the caller can fall back', async () => {
    const throwing = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(
      await uploadToLens(throwing as unknown as typeof fetch, bytes, 'image/png', 'en')
    ).toBeNull()
    const rejected = vi.fn(async () => ({
      status: 400,
      ok: false,
      url: '',
      headers: new Headers(),
    }))
    expect(
      await uploadToLens(rejected as unknown as typeof fetch, bytes, 'image/png', 'en')
    ).toBeNull()
    const offsite = vi.fn(async () => ({
      status: 302,
      ok: false,
      url: '',
      headers: new Headers({ location: 'https://evil.example/x' }),
    }))
    expect(
      await uploadToLens(offsite as unknown as typeof fetch, bytes, 'image/png', 'en')
    ).toBeNull()
    expect(LENS_HOME_URL).toBe('https://lens.google.com/')
  })
})

describe('formatBytes', () => {
  it('formats sizes', async () => {
    const { formatBytes } = await import('../utils/format.ts')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(3_500_000)).toBe('3.3 MB')
    expect(formatBytes(3_500_000, 'tr')).toBe('3,3 MB')
  })
})
