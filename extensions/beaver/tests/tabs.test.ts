import { describe, it, expect } from 'vitest'
import { TabStore, TAB_TTL_MS } from '../utils/tabs.ts'
import type { MediaPacket, PacketMedia } from '../types.ts'

const now = 1_800_000_000_000

function item(id: string, overrides: Partial<PacketMedia> = {}): PacketMedia {
  return {
    id,
    kind: 'hls',
    url: `https://cdn.example.com/${id}/master.m3u8?sig=SIGNED`,
    audioUrl: null,
    audioOptions: [],
    mime: null,
    size: null,
    width: 1920,
    height: 1080,
    duration: 60,
    title: `Video ${id}`,
    isLive: false,
    group: null,
    coverUrl: null,
    referer: 'https://example.com/',
    origin: 'https://example.com',
    headers: { Authorization: 'Bearer SECRET' },
    cookieDomain: 'cdn.example.com',
    ...overrides,
  }
}

function packet(media: PacketMedia[], overrides: Partial<MediaPacket> = {}): MediaPacket {
  return {
    v: 1,
    ts: now,
    browser: 'chrome',
    tab: { id: 1, url: 'https://example.com/watch', title: 'Watch page' },
    userAgent: 'UA',
    cookies: { 'cdn.example.com': 'session=COOKIE' },
    media,
    ...overrides,
  }
}

describe('TabStore', () => {
  it('stores media with the cookie of its own packet', () => {
    const s = new TabStore()
    s.applyMedia(packet([item('a')]), now)
    expect(s.get(1, 'a')?.cookie).toBe('session=COOKIE')
    expect(s.get(1, 'a')?.userAgent).toBe('UA')
    expect(s.tabCount).toBe(1)
  })

  it('a media item without cookieDomain gets no cookie', () => {
    const s = new TabStore()
    s.applyMedia(packet([item('a', { cookieDomain: null })]), now)
    expect(s.get(1, 'a')?.cookie).toBeNull()
  })

  it('re-sent ids update the entry and keep its order and started flag', () => {
    const s = new TabStore()
    s.applyMedia(packet([item('a'), item('b')]), now)
    s.markStarted(1, 'a')
    s.applyMedia(packet([item('a', { title: 'New title' })], { cookies: {} }), now + 1000)
    const a = s.get(1, 'a')!
    expect(a.title).toBe('New title')
    expect(a.started).toBe(true)
    expect(a.addedAt).toBe(now)
    // cookieDomain missing from the new packet → no cookie carried over
    expect(a.cookie).toBeNull()
  })

  it('keeps at most 500 media per tab, dropping the oldest', () => {
    const s = new TabStore()
    s.applyMedia(packet(Array.from({ length: 300 }, (_, i) => item(`a${i}`))), now)
    s.applyMedia(packet(Array.from({ length: 300 }, (_, i) => item(`b${i}`))), now + 1)
    const tab = s.view()[0]
    expect(s.mediaCount(1)).toBe(500)
    expect(s.get(1, 'a0')).toBeUndefined()
    expect(s.get(1, 'a99')).toBeUndefined()
    expect(s.get(1, 'a100')).toBeDefined()
    expect(tab.rows.length).toBe(500)
  })

  it('closeTab drops the tab with its media and cookies', () => {
    const s = new TabStore()
    s.applyMedia(packet([item('a')]), now)
    s.closeTab(1)
    expect(s.get(1, 'a')).toBeUndefined()
    expect(s.tabCount).toBe(0)
  })

  it('sweep drops tabs without a packet for 30 minutes', () => {
    const s = new TabStore()
    expect(TAB_TTL_MS).toBe(30 * 60_000)
    s.applyMedia(packet([item('a')]), now)
    s.applyMedia(packet([item('b')], { tab: { id: 2, url: null, title: 'B' } }), now + 10 * 60_000)
    expect(s.sweep(now + TAB_TTL_MS)).toBe(0)
    expect(s.sweep(now + TAB_TTL_MS + 1)).toBe(1)
    expect(s.get(1, 'a')).toBeUndefined()
    expect(s.get(2, 'b')).toBeDefined()
  })

  it('remove deletes one media item', () => {
    const s = new TabStore()
    s.applyMedia(packet([item('a'), item('b')]), now)
    expect(s.remove(1, 'a')).toBe(true)
    expect(s.get(1, 'a')).toBeUndefined()
    expect(s.remove(1, 'zzz')).toBe(false)
  })

  describe('snapshot / restore', () => {
    it('round-trips tabs without cookies or headers', () => {
      const s = new TabStore()
      s.applyMedia(packet([item('a'), item('b')]), now)
      s.markStarted(1, 'a')
      const snap = s.snapshot()
      expect(JSON.stringify(snap)).not.toContain('COOKIE')
      expect(JSON.stringify(snap)).not.toContain('SECRET')
      expect(snap[0].media[0].cookie).toBeNull()
      expect(snap[0].media[0].headers).toEqual({})

      const other = new TabStore()
      expect(other.restore(snap, now)).toBe(1)
      expect(other.tabCount).toBe(1)
      expect(other.get(1, 'a')?.title).toBe('Video a')
      expect(other.get(1, 'a')?.url).toContain('master.m3u8')
      expect(other.get(1, 'a')?.started).toBe(true)
      expect(other.get(1, 'a')?.cookie).toBeNull()
      expect(other.get(1, 'a')?.headers).toEqual({})
      expect(other.get(1, 'b')?.id).toBe('b')
    })

    it('restore drops expired tabs and ignores junk', () => {
      const s = new TabStore()
      s.applyMedia(packet([item('a')]), now)
      const snap = s.snapshot()
      snap.push({ id: 'bad' } as never)
      const other = new TabStore()
      expect(other.restore(snap, now + TAB_TTL_MS + 1)).toBe(0)
      expect(other.tabCount).toBe(0)
      expect(other.restore(null, now)).toBe(0)
      expect(other.restore('x', now)).toBe(0)
    })
  })

  describe('view', () => {
    it('contains no cookies, headers, user agent, referer or full URLs', () => {
      const s = new TabStore()
      s.applyMedia(packet([item('a')]), now)
      const json = JSON.stringify(s.view())
      for (const secret of ['COOKIE', 'SECRET', 'SIGNED', '"UA"', 'example.com/"', 'Bearer']) {
        expect(json).not.toContain(secret)
      }
      const row = s.view()[0].rows[0]
      expect(row.host).toBe('cdn.example.com')
      expect(row.file).toBe('master.m3u8')
    })

    it('orders tabs by last packet, newest first, with tab host', () => {
      const s = new TabStore()
      s.applyMedia(packet([item('a')]), now)
      s.applyMedia(
        packet([item('b')], { tab: { id: 2, url: 'https://other.org/x', title: 'Other' } }),
        now + 5
      )
      const tabs = s.view()
      expect(tabs.map((t) => t.id)).toEqual([2, 1])
      expect(tabs[0].host).toBe('other.org')
    })

    it('folds variants, audio and subtitle renditions into their master row', () => {
      const s = new TabStore()
      s.applyMedia(
        packet([
          item('m', {
            group: { id: 'g', role: 'master', label: 'Auto', masterId: null, bandwidth: null },
          }),
          item('v1', {
            group: { id: 'g', role: 'variant', label: '720p', masterId: 'm', bandwidth: 1 },
          }),
          item('v2', {
            group: { id: 'g', role: 'variant', label: '1080p', masterId: 'm', bandwidth: 2 },
          }),
          item('au', {
            kind: 'audio',
            group: { id: 'g', role: 'audio', label: 'English', masterId: 'm', bandwidth: null },
          }),
          item('sub', {
            kind: 'subtitle',
            group: { id: 'g', role: 'subtitle', label: 'EN', masterId: 'm', bandwidth: null },
          }),
          item('lone', {
            group: { id: 'h', role: 'variant', label: '480p', masterId: 'gone', bandwidth: 1 },
          }),
        ]),
        now
      )
      const rows = s.view()[0].rows
      expect(rows.map((r) => r.id)).toEqual(['m', 'lone'])
      expect(rows[0].variants).toBe(2)
      expect(rows[0].subtitles).toBe(1)
    })

    it('drops a row title that only repeats the tab title', () => {
      const s = new TabStore()
      s.applyMedia(
        packet([item('same', { title: 'Watch page' }), item('own', { title: 'Trailer' })]),
        now
      )
      const [same, own] = s.view()[0].rows
      expect(same.title).toBe('')
      expect(own.title).toBe('Trailer')
    })

    it('says which preview a row has: image, text or a cover thumbnail', () => {
      const s = new TabStore()
      s.applyMedia(
        packet([
          item('img', { kind: 'image', url: 'https://x.org/p.jpg' }),
          item('sub', { kind: 'subtitle', url: 'https://x.org/en.vtt' }),
          item('txt', { kind: 'video', url: 'https://x.org/notes.txt', mime: 'text/plain' }),
          item('cov', { coverUrl: 'https://x.org/poster.jpg' }),
          item('none'),
        ]),
        now
      )
      expect(s.view()[0].rows.map((r) => r.preview)).toEqual([
        'image',
        'text',
        'text',
        'thumbnail',
        null,
      ])
      expect(JSON.stringify(s.view())).not.toContain('poster.jpg')
    })

    it('pageSubtitles lists the direct subtitle files of a tab, without URLs', () => {
      const s = new TabStore()
      s.applyMedia(
        packet([
          item('m'),
          item('srt', { kind: 'subtitle', url: 'https://x.org/sub/tr.srt?sig=SIGNED' }),
          item('vtt', {
            kind: 'subtitle',
            url: 'https://x.org/en.vtt',
            group: { id: 'g', role: 'subtitle', label: 'English', masterId: 'm', bandwidth: null },
          }),
          item('hls', { kind: 'subtitle', url: 'https://x.org/subs.m3u8' }),
        ]),
        now
      )
      expect(s.pageSubtitles(1)).toEqual([
        { mediaId: 'srt', name: 'tr.srt' },
        { mediaId: 'vtt', name: 'English' },
      ])
      expect(s.pageSubtitles(99)).toEqual([])
    })

    it('marks direct files and lists audio tracks', () => {
      const s = new TabStore()
      s.applyMedia(
        packet([
          item('f', { kind: 'video', url: 'https://x.org/clip.mp4' }),
          item('h', {
            audioOptions: [
              { url: 'https://x.org/en.m3u8', label: 'English' },
              { url: 'https://x.org/tr.m3u8', label: 'Turkish' },
            ],
          }),
        ]),
        now
      )
      const [f, h] = s.view()[0].rows
      expect(f.direct).toBe(true)
      expect(h.direct).toBe(false)
      expect(h.audioTracks).toEqual(['English', 'Turkish'])
      expect(h.quality).toBe('1080p')
    })
  })
})
