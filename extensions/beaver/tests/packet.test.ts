import { describe, it, expect } from 'vitest'
import { parseMediaPacket, parseTabClosedPacket, MAX_MEDIA_PER_TAB } from '../utils/packet.ts'

const now = 1_800_000_000_000

function media(overrides: Record<string, unknown> = {}) {
  return {
    id: '412:7',
    kind: 'hls',
    url: 'https://cdn.example.com/v/master.m3u8',
    audioUrl: null,
    audioOptions: [{ url: 'https://cdn.example.com/a/en.m3u8', label: 'English' }],
    mime: 'application/vnd.apple.mpegurl',
    size: null,
    width: 1920,
    height: 1080,
    duration: 642.5,
    title: 'Example video',
    isLive: false,
    group: { id: 'g1', role: 'master', label: '1080p', masterId: null, bandwidth: 5200000 },
    coverUrl: 'https://example.com/poster.jpg',
    referer: 'https://example.com/',
    origin: 'https://example.com',
    headers: { Authorization: 'Bearer x' },
    cookieDomain: 'cdn.example.com',
    ...overrides,
  }
}

function packet(overrides: Record<string, unknown> = {}) {
  return {
    v: 1,
    ts: now,
    browser: 'chrome',
    tab: { id: 412, url: 'https://example.com/watch/1', title: 'Example video' },
    userAgent: 'Mozilla/5.0',
    cookies: { 'cdn.example.com': 'session=a' },
    media: [media()],
    ...overrides,
  }
}

describe('parseMediaPacket', () => {
  it('accepts the documented packet', () => {
    const r = parseMediaPacket(packet())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.packet.media[0].cookieDomain).toBe('cdn.example.com')
    expect(r.packet.tab.id).toBe(412)
  })

  it('accepts minimal media (nulls / missing optional fields)', () => {
    const r = parseMediaPacket(
      packet({
        cookies: {},
        media: [{ id: 'a', kind: 'video', url: 'https://x.org/a.mp4' }],
      })
    )
    expect(r.ok).toBe(true)
  })

  it.each([
    ['wrong version', { v: 2 }],
    ['missing ts', { ts: undefined }],
    ['bad tab id', { tab: { id: -1, url: 'https://a', title: '' } }],
    ['non-http media url', { media: [media({ url: 'file:///etc/passwd' })] }],
    ['unknown kind', { media: [media({ kind: 'exe' })] }],
    ['non-http audio url', { media: [media({ audioUrl: 'javascript:1' })] }],
    ['cookieDomain not in packet', { media: [media({ cookieDomain: 'other.example.com' })] }],
    ['header with newline', { media: [media({ headers: { X: 'a\nb' } })] }],
    ['cookie with newline', { cookies: { 'cdn.example.com': 'a\nb' } }],
    ['media not an array', { media: {} }],
    [
      'too many media',
      { media: Array.from({ length: MAX_MEDIA_PER_TAB + 1 }, (_, i) => media({ id: `m${i}` })) },
    ],
  ])('rejects %s', (_label, overrides) => {
    expect(parseMediaPacket(packet(overrides)).ok).toBe(false)
  })

  it('rejects non-objects', () => {
    expect(parseMediaPacket(null).ok).toBe(false)
    expect(parseMediaPacket('x').ok).toBe(false)
  })
})

describe('parseTabClosedPacket', () => {
  it('accepts { v, ts, tab: { id } }', () => {
    expect(parseTabClosedPacket({ v: 1, ts: now, tab: { id: 3 } })).toEqual({
      ok: true,
      packet: { v: 1, ts: now, tab: { id: 3 } },
    })
  })

  it('rejects a bad tab id', () => {
    expect(parseTabClosedPacket({ v: 1, ts: now, tab: { id: 'x' } }).ok).toBe(false)
  })
})
