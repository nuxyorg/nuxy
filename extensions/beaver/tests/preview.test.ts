// cspell:words TOPSECRET WEBVTT ENDLIST EXTINF EXTM Merhaba nseg TARGETDURATION
import { describe, it, expect, vi } from 'vitest'
import {
  fetchPreview,
  fetchSubtitlePreview,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  previewTypeOf,
  previewHeaders,
} from '../utils/preview.ts'
import type { StoredMedia } from '../types.ts'

function media(overrides: Partial<StoredMedia> = {}): StoredMedia {
  return {
    id: 'm',
    kind: 'hls',
    url: 'https://cdn.example.com/v/master.m3u8',
    audioUrl: null,
    audioOptions: [],
    mime: null,
    size: null,
    width: null,
    height: null,
    duration: null,
    title: null,
    isLive: false,
    group: null,
    coverUrl: null,
    referer: 'https://example.com/',
    origin: 'https://example.com',
    headers: { Authorization: 'Bearer X', Range: 'bytes=0-', 'Sec-Fetch-Mode': 'cors' },
    cookieDomain: 'cdn.example.com',
    cookie: 'session=TOPSECRET',
    userAgent: 'UA',
    addedAt: 0,
    updatedAt: 0,
    started: false,
    ...overrides,
  }
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

function response(
  body: Uint8Array<ArrayBuffer> | string,
  headers: Record<string, string> = {},
  status = 200
) {
  return new Response(body, { status, headers })
}

describe('previewTypeOf', () => {
  it('image kind, then text (subtitle, text mime or extension), then cover', () => {
    expect(previewTypeOf(media({ kind: 'image', coverUrl: 'https://x/c.jpg' }))).toBe('image')
    expect(previewTypeOf(media({ kind: 'subtitle' }))).toBe('text')
    expect(previewTypeOf(media({ kind: 'video', mime: 'application/json' }))).toBe('text')
    expect(previewTypeOf(media({ kind: 'video', url: 'https://x/readme.TXT?a=1' }))).toBe('text')
    expect(previewTypeOf(media({ coverUrl: 'https://x/c.jpg' }))).toBe('thumbnail')
    expect(previewTypeOf(media())).toBeNull()
  })
})

describe('previewHeaders', () => {
  it('sends the cookie and media headers only to the media host', () => {
    const m = media()
    expect(previewHeaders(m, 'https://cdn.example.com/a.vtt')).toEqual({
      'User-Agent': 'UA',
      Referer: 'https://example.com/',
      Authorization: 'Bearer X',
      Cookie: 'session=TOPSECRET',
    })
    expect(previewHeaders(m, 'https://img.other.net/poster.jpg')).toEqual({
      'User-Agent': 'UA',
      Referer: 'https://example.com/',
    })
  })
})

describe('fetchPreview', () => {
  it('returns an image as a data URL (type sniffed from the bytes)', async () => {
    const fetchFn = vi.fn(async () => response(PNG, { 'content-type': 'application/octet-stream' }))
    const res = await fetchPreview(fetchFn, 'https://x/p', {}, 'image')
    expect(res).toEqual({
      type: 'image',
      data: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`,
      truncated: false,
    })
  })

  it('refuses non-images, too large images and HTTP errors', async () => {
    const html = vi.fn(async () => response('<html>', { 'content-type': 'text/html' }))
    expect(await fetchPreview(html, 'https://x/p', {}, 'thumbnail')).toBeNull()
    const big = vi.fn(async () => response(new Uint8Array(MAX_IMAGE_BYTES + 1).fill(0x89)))
    expect(await fetchPreview(big, 'https://x/p', {}, 'image')).toBeNull()
    const gone = vi.fn(async () => response(PNG, {}, 404))
    expect(await fetchPreview(gone, 'https://x/p', {}, 'image')).toBeNull()
  })

  it('returns text, cut at the size limit', async () => {
    const small = vi.fn(async () => response('WEBVTT\n\n00:00.000 --> 00:01.000\nHi'))
    expect(await fetchPreview(small, 'https://x/a.vtt', {}, 'text')).toEqual({
      type: 'text',
      data: 'WEBVTT\n\n00:00.000 --> 00:01.000\nHi',
      truncated: false,
    })
    const long = vi.fn(async () => response('a'.repeat(MAX_TEXT_BYTES + 10)))
    const res = await fetchPreview(long, 'https://x/a.txt', {}, 'text')
    expect(res?.data).toHaveLength(MAX_TEXT_BYTES)
    expect(res?.truncated).toBe(true)
  })

  it('passes the headers and never throws', async () => {
    const fetchFn = vi.fn(async () => response('x'))
    await fetchPreview(fetchFn, 'https://x/a.txt', { Referer: 'https://r/' }, 'text')
    expect(fetchFn).toHaveBeenCalledWith(
      'https://x/a.txt',
      expect.objectContaining({ headers: { Referer: 'https://r/' }, redirect: 'follow' })
    )
    const failing = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(await fetchPreview(failing, 'https://x/a.txt', {}, 'text')).toBeNull()
  })
})

describe('fetchSubtitlePreview', () => {
  it('a WebVTT file is shown as is', async () => {
    const fetchFn = vi.fn(async () => response('WEBVTT\n\n00:00.000 --> 00:01.000\nHi'))
    const res = await fetchSubtitlePreview(fetchFn, 'https://x/en.vtt', { Referer: 'https://r/' })
    expect(res?.data).toBe('WEBVTT\n\n00:00.000 --> 00:01.000\nHi')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('an HLS subtitle playlist shows its first segment (relative URI resolved)', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith('.m3u8')
        ? response(
            '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg/0.vtt?t=1\n#EXTINF:6,\nseg/1.vtt\n'
          )
        : response('WEBVTT\n\n00:00.000 --> 00:06.000\nMerhaba')
    )
    const res = await fetchSubtitlePreview(
      fetchFn as unknown as typeof fetch,
      'https://x/subs/tr.m3u8',
      {
        Referer: 'https://r/',
      }
    )
    expect(res).toEqual({
      type: 'text',
      data: 'WEBVTT\n\n00:00.000 --> 00:06.000\nMerhaba',
      truncated: true,
    })
    expect(fetchFn).toHaveBeenLastCalledWith(
      'https://x/subs/seg/0.vtt?t=1',
      expect.objectContaining({ headers: { Referer: 'https://r/' } })
    )
  })

  it('a playlist without segments gives null', async () => {
    const fetchFn = vi.fn(async () => response('#EXTM3U\n#EXT-X-ENDLIST\n'))
    expect(await fetchSubtitlePreview(fetchFn, 'https://x/a.m3u8', {})).toBeNull()
  })
})
