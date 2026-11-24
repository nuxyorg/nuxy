// cspell:words TOPSECRET HEADERSECRET WEBVTT
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { type CoreContext, type DeeplinkPayload } from '@nuxyorg/extension-sdk'
import { createMockCore, type MockIpcHandler } from '@nuxyorg/extension-sdk/testing'
import { register, BEAVER_ID } from '../backend.ts'
import {
  b64urlEncode,
  computeKeyId,
  encryptEnvelope,
  importPairingKey,
  parsePairingCode,
} from '../utils/crypto.ts'
import type { ListResult, PairingResult } from '../types.ts'

const VD = 'com.nuxy.video-downloader'
const NOW = 1_800_000_000_000
const RAW = new Uint8Array(32).map((_, i) => i * 3)
const COOKIE = 'session=TOPSECRET'
const AUTH = 'Bearer HEADERSECRET'

function mediaPacket(
  overrides: Record<string, unknown> = {},
  mediaOverrides: Record<string, unknown> = {}
) {
  return {
    v: 1,
    ts: NOW,
    browser: 'chrome',
    tab: { id: 412, url: 'https://example.com/watch/1', title: 'Example video' },
    userAgent: 'Mozilla/5.0 Test',
    cookies: { 'cdn.example.com': COOKIE },
    media: [
      {
        id: '412:7',
        kind: 'hls',
        url: 'https://cdn.example.com/v/master.m3u8?sig=SIGNED',
        audioOptions: [{ url: 'https://cdn.example.com/a/en.m3u8', label: 'English' }],
        height: 1080,
        title: 'Example video',
        referer: 'https://example.com/',
        origin: 'https://example.com',
        headers: { Authorization: AUTH },
        cookieDomain: 'cdn.example.com',
        ...mediaOverrides,
      },
    ],
    ...overrides,
  }
}

describe('beaver backend', () => {
  let core: CoreContext
  let handlers: Record<string, MockIpcHandler>
  let onBackground: (p: DeeplinkPayload) => void
  let stored: Record<string, unknown>
  let keyId: string

  async function deeplink(
    path: string,
    body: unknown,
    opts: { k?: string; raw?: Uint8Array } = {}
  ) {
    const key = await importPairingKey(opts.raw ?? RAW)
    const d = await encryptEnvelope(key, path, JSON.stringify(body))
    onBackground({
      extensionId: BEAVER_ID,
      path,
      query: { bg: '1', k: opts.k ?? keyId, d },
      source: 'external',
    })
    await vi.advanceTimersByTimeAsync(0)
    return d
  }

  const list = async () => (await handlers.list()) as ListResult
  const allLogs = () =>
    JSON.stringify([
      vi.mocked(core.logger.info).mock.calls,
      vi.mocked(core.logger.warn).mock.calls,
      vi.mocked(core.logger.error).mock.calls,
      vi.mocked(core.logger.silly).mock.calls,
    ])

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    keyId = await computeKeyId(RAW)
    stored = {
      'pairing.json': { key: b64urlEncode(RAW), keyId, createdAt: NOW - 1000, pairedAt: null },
    }
    ;({ core, handlers } = createMockCore({
      storage: {
        read: vi.fn(async (file: string) => stored[file] ?? null),
        write: vi.fn(async (file: string, data: unknown) => {
          stored[file] = data
        }),
      },
      deeplinks: {
        onBackground: vi.fn((fn: (p: DeeplinkPayload) => void) => {
          onBackground = fn
          return () => {}
        }),
      },
      extensions: {
        // Like the kernel broker: resolves with the target's return value.
        invoke: vi.fn(async (_id: string, channel: string) =>
          channel === 'getFormats'
            ? {
                title: 'T',
                thumbnail: null,
                formats: [
                  { formatId: '1', ext: 'mp4', resolution: '1920x1080', filesize: null, note: '' },
                ],
              }
            : { jobId: 'job-1' }
        ),
      },
    }))
    register(core)
    await vi.advanceTimersByTimeAsync(0)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('registers a tool and a background listener', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'beaver' })
    expect(core.deeplinks.onBackground).toHaveBeenCalledTimes(1)
  })

  describe('pairing', () => {
    it('generates and stores a 32-byte key on first start', async () => {
      stored = {}
      ;({ core, handlers } = createMockCore({
        storage: {
          read: vi.fn(async (f: string) => stored[f] ?? null),
          write: vi.fn(async (f: string, d: unknown) => {
            stored[f] = d
          }),
        },
      }))
      register(core)
      const p = (await handlers.pairing({ reveal: true })) as PairingResult
      const saved = stored['pairing.json'] as { key: string; keyId: string }
      expect(saved.keyId).toMatch(/^[0-9a-f]{8}$/)
      expect(parsePairingCode(p.code!)).not.toBeNull()
      expect(p.keyId).toBe(saved.keyId)
    })

    it('reveals the code only on request', async () => {
      const p = (await handlers.pairing({})) as PairingResult
      expect(p.code).toBeUndefined()
      expect(p).toEqual({ keyId, paired: false })
      const r = (await handlers.pairing({ reveal: true })) as PairingResult
      expect(r.code).toBe(`beaver1:${b64urlEncode(RAW)}`)
    })

    it('becomes paired after the first valid packet', async () => {
      await deeplink('media', mediaPacket())
      expect(((await handlers.pairing({})) as PairingResult).paired).toBe(true)
      expect((stored['pairing.json'] as { pairedAt: number }).pairedAt).toBe(NOW)
    })

    it('re-pair makes a new key; packets with the old key are rejected', async () => {
      const next = (await handlers.repair()) as PairingResult
      expect(next.keyId).not.toBe(keyId)
      expect(next.paired).toBe(false)
      await deeplink('media', mediaPacket())
      expect((await list()).tabs).toHaveLength(0)
      expect(core.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unknown key'))
      await deeplink('media', mediaPacket(), { k: next.keyId })
      expect((await list()).tabs).toHaveLength(0)
    })
  })

  describe('background packets (§11)', () => {
    it('lists a valid encrypted packet without any secret', async () => {
      await deeplink('media', mediaPacket())
      const res = await list()
      expect(res.tabs).toHaveLength(1)
      expect(res.tabs[0].rows[0]).toMatchObject({
        id: '412:7',
        host: 'cdn.example.com',
        quality: '1080p',
      })
      const json = JSON.stringify(res)
      for (const s of ['TOPSECRET', 'HEADERSECRET', 'SIGNED', 'Mozilla'])
        expect(json).not.toContain(s)
    })

    it('rejects a forged packet (wrong key) and a tampered one', async () => {
      await deeplink('media', mediaPacket(), { raw: new Uint8Array(32).fill(9) })
      const key = await importPairingKey(RAW)
      const d = await encryptEnvelope(key, 'media', JSON.stringify(mediaPacket()))
      onBackground({
        extensionId: BEAVER_ID,
        path: 'media',
        query: { k: keyId, d: d.slice(0, -2) + (d.endsWith('AA') ? 'BB' : 'AA') },
        source: 'external',
      })
      await vi.advanceTimersByTimeAsync(0)
      expect((await list()).tabs).toHaveLength(0)
    })

    it('rejects an unknown keyId and a missing d', async () => {
      await deeplink('media', mediaPacket(), { k: 'deadbeef' })
      onBackground({
        extensionId: BEAVER_ID,
        path: 'media',
        query: { k: keyId },
        source: 'external',
      })
      await vi.advanceTimersByTimeAsync(0)
      expect((await list()).tabs).toHaveLength(0)
    })

    it('rejects a media packet sent on the tab-closed path (AAD)', async () => {
      const key = await importPairingKey(RAW)
      const d = await encryptEnvelope(key, 'media', JSON.stringify(mediaPacket()))
      onBackground({
        extensionId: BEAVER_ID,
        path: 'tab-closed',
        query: { k: keyId, d },
        source: 'external',
      })
      await list()
      expect(core.logger.warn).toHaveBeenCalledWith(expect.stringContaining('decrypt'))
    })

    it('drops a replayed deeplink and an old ts', async () => {
      const d = await deeplink('media', mediaPacket())
      await handlers.remove({ tabId: 412, mediaId: '412:7' })
      onBackground({
        extensionId: BEAVER_ID,
        path: 'media',
        query: { k: keyId, d },
        source: 'external',
      })
      await vi.advanceTimersByTimeAsync(0)
      expect((await list()).tabs[0].rows).toHaveLength(0)
      await deeplink(
        'media',
        mediaPacket({ ts: NOW - 6 * 60_000, tab: { id: 9, url: null, title: 'x' } })
      )
      expect((await list()).tabs.map((t) => t.id)).toEqual([412])
    })

    it('rejects a schema-invalid packet (cookieDomain absent from the packet)', async () => {
      await deeplink('media', mediaPacket({}, { cookieDomain: 'elsewhere.example.com' }))
      expect((await list()).tabs).toHaveLength(0)
    })

    it('tab-closed drops the tab', async () => {
      await deeplink('media', mediaPacket())
      await deeplink('tab-closed', { v: 1, ts: NOW, tab: { id: 412 } })
      expect((await list()).tabs).toHaveLength(0)
    })

    it('never starts a download from a background packet', async () => {
      await deeplink('media', mediaPacket())
      expect(core.extensions.invoke).not.toHaveBeenCalled()
      expect(core.shell.spawn).not.toHaveBeenCalled()
    })

    it('drops tabs after 30 minutes without a packet (sweep every minute)', async () => {
      await deeplink('media', mediaPacket())
      // Wait for the packet (and its persist) before moving the clock.
      expect((await list()).tabs).toHaveLength(1)
      // One sweep short of expiry — tab must still be there.
      await vi.advanceTimersByTimeAsync(30 * 60_000 - 60_000)
      expect((await list()).tabs).toHaveLength(1)
      // Past TTL, then a full sweep period so the interval runs after expiry.
      await vi.advanceTimersByTimeAsync(60_000 + 60_000)
      expect((await list()).tabs).toHaveLength(0)
    })

    it('keeps cookies out of storage and logs', async () => {
      await deeplink('media', mediaPacket())
      await deeplink('media', mediaPacket({}, { cookieDomain: 'nope.example' }))
      await list()
      expect(JSON.stringify(stored)).not.toContain('TOPSECRET')
      expect(JSON.stringify(stored)).not.toContain('HEADERSECRET')
      expect(allLogs()).not.toContain('TOPSECRET')
      expect(allLogs()).not.toContain('HEADERSECRET')
      expect(allLogs()).not.toContain('SIGNED')
    })

    it('keeps tabs across a backend reload', async () => {
      await deeplink('media', mediaPacket())
      expect((await list()).tabs).toHaveLength(1)
      expect(stored['tabs.json']).toBeDefined()
      ;({ core, handlers } = createMockCore({
        storage: {
          read: vi.fn(async (file: string) => stored[file] ?? null),
          write: vi.fn(async (file: string, data: unknown) => {
            stored[file] = data
          }),
        },
        deeplinks: {
          onBackground: vi.fn((fn: (p: DeeplinkPayload) => void) => {
            onBackground = fn
            return () => {}
          }),
        },
        extensions: {
          invoke: vi.fn(async () => ({ jobId: 'job-1' })),
        },
      }))
      register(core)
      await vi.advanceTimersByTimeAsync(0)

      const after = await list()
      expect(after.tabs).toHaveLength(1)
      expect(after.tabs[0].id).toBe(412)
      expect(after.tabs[0].rows[0].id).toBe('412:7')
      expect(JSON.stringify(stored)).not.toContain('TOPSECRET')
      expect(JSON.stringify(stored)).not.toContain('HEADERSECRET')
    })

    it('ignores paths it does not handle', async () => {
      onBackground({ extensionId: BEAVER_ID, path: 'other', query: {}, source: 'external' })
      await vi.advanceTimersByTimeAsync(0)
      expect((await list()).tabs).toHaveLength(0)
    })
  })

  describe('formats / download (after Enter)', () => {
    beforeEach(async () => {
      await deeplink('media', mediaPacket())
    })

    it('formats asks video-downloader with the media context', async () => {
      const res = (await handlers.formats({ tabId: 412, mediaId: '412:7' })) as {
        formats: unknown[]
      }
      expect(res.formats).toHaveLength(1)
      expect(core.extensions.invoke).toHaveBeenCalledWith(VD, 'getFormats', {
        url: 'https://cdn.example.com/v/master.m3u8?sig=SIGNED',
        referer: 'https://example.com/',
        origin: 'https://example.com',
        userAgent: 'Mozilla/5.0 Test',
        headers: { Authorization: AUTH },
        cookies: COOKIE,
        cookieDomain: 'cdn.example.com',
      })
    })

    it('download hands everything to downloadMedia and marks the row started', async () => {
      const res = await handlers.download({ tabId: 412, mediaId: '412:7', formatId: '1' })
      expect(res).toEqual({ jobId: 'job-1' })
      expect(core.extensions.invoke).toHaveBeenCalledWith(VD, 'downloadMedia', {
        url: 'https://cdn.example.com/v/master.m3u8?sig=SIGNED',
        audioUrl: 'https://cdn.example.com/a/en.m3u8',
        audioOnly: false,
        formatId: '1',
        fileName: 'Example video',
        referer: 'https://example.com/',
        origin: 'https://example.com',
        userAgent: 'Mozilla/5.0 Test',
        headers: { Authorization: AUTH },
        cookies: COOKIE,
        cookieDomain: 'cdn.example.com',
      })
      expect((await list()).tabs[0].rows[0].started).toBe(true)
    })

    it('audioTrack -1 downloads without separate audio', async () => {
      await handlers.download({ tabId: 412, mediaId: '412:7', audioTrack: -1 })
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload.audioUrl).toBeUndefined()
    })

    it('audio only with a track downloads that track', async () => {
      await handlers.download({ tabId: 412, mediaId: '412:7', audioOnly: true })
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload).toMatchObject({ url: 'https://cdn.example.com/a/en.m3u8', audioOnly: true })
      expect(payload.audioUrl).toBeUndefined()
    })

    it('reports a video-downloader error (broker rejects)', async () => {
      vi.mocked(core.extensions.invoke).mockRejectedValueOnce(new Error('boom'))
      await expect(handlers.download({ tabId: 412, mediaId: '412:7' })).rejects.toThrow('boom')
      expect((await list()).tabs[0].rows[0].started).toBe(false)
    })

    it('also accepts an IpcResult-shaped answer', async () => {
      vi.mocked(core.extensions.invoke).mockResolvedValueOnce({ success: false, error: 'nope' })
      await expect(handlers.download({ tabId: 412, mediaId: '412:7' })).rejects.toThrow('nope')
      vi.mocked(core.extensions.invoke).mockResolvedValueOnce({
        success: true,
        data: { jobId: 'j2' },
      })
      expect(await handlers.download({ tabId: 412, mediaId: '412:7' })).toEqual({ jobId: 'j2' })
    })

    it('rejects unknown or malformed refs', async () => {
      await expect(handlers.download({ tabId: 1, mediaId: 'x' })).rejects.toThrow()
      await expect(handlers.formats({ tabId: '412', mediaId: '412:7' })).rejects.toThrow()
    })

    it('mediaUrl returns the URL on explicit request only', async () => {
      expect(await handlers.mediaUrl({ tabId: 412, mediaId: '412:7' })).toEqual({
        url: 'https://cdn.example.com/v/master.m3u8?sig=SIGNED',
      })
    })

    it('a marked video+audio format merges in yt-dlp, without the separate audio', async () => {
      await handlers.download({ tabId: 412, mediaId: '412:7', formatId: '137+140', audioTrack: 0 })
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload).toMatchObject({ formatId: '137+140', audioOnly: false })
      expect(payload.audioUrl).toBeUndefined()
    })

    it('subtitles go to yt-dlp to embed, without the separate audio', async () => {
      await handlers.download({ tabId: 412, mediaId: '412:7', subtitleLangs: ['tr', 'en'] })
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload.subtitleLangs).toEqual(['tr', 'en'])
      expect(payload.audioUrl).toBeUndefined()
    })

    it('formats lists yt-dlp subtitles, then the subtitle files of the page', async () => {
      await deeplink(
        'media',
        mediaPacket({}, { id: '412:9', kind: 'subtitle', url: 'https://cdn.example.com/tr.srt' })
      )
      vi.mocked(core.extensions.invoke).mockResolvedValueOnce({
        title: 'T',
        formats: [],
        subtitles: [
          { lang: 'tr', name: 'Turkish', ext: 'vtt', url: 'https://subs.example.net/tr.vtt' },
        ],
      } as never)
      const res = (await handlers.formats({ tabId: 412, mediaId: '412:7' })) as {
        subtitles: unknown[]
      }
      expect(JSON.stringify(res)).not.toContain('subs.example.net')
      expect(res.subtitles).toEqual([
        { key: 'ytdlp:tr', lang: 'tr', name: 'Turkish', ext: 'vtt', source: 'ytdlp' },
        { key: 'page:412:9', lang: '', name: 'tr.srt', ext: 'srt', source: 'page' },
      ])
      expect(JSON.stringify(res)).not.toContain('cdn.example.com')
    })

    it('page subtitles go to downloadMedia as URLs, with the part labels', async () => {
      await deeplink(
        'media',
        mediaPacket({}, { id: '412:9', kind: 'subtitle', url: 'https://cdn.example.com/tr.srt' })
      )
      await handlers.download({
        tabId: 412,
        mediaId: '412:7',
        pageSubtitles: ['412:9', 'gone'],
        partLabels: { '140': 'Turkish' },
      })
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload.subtitleUrls).toEqual([
        { url: 'https://cdn.example.com/tr.srt', name: 'tr.srt' },
      ])
      expect(payload.partLabels).toEqual({ '140': 'Turkish' })
    })

    it('remove drops a row', async () => {
      const res = (await handlers.remove({ tabId: 412, mediaId: '412:7' })) as ListResult
      expect(res.tabs[0].rows).toHaveLength(0)
    })
  })

  describe('preview', () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    let fetchMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      fetchMock = vi.fn(async (url: string) =>
        url.endsWith('.vtt') ? new Response('WEBVTT') : new Response(PNG)
      )
      vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('fetches a cover thumbnail once, with the page context, and caches it', async () => {
      await deeplink('media', mediaPacket({}, { coverUrl: 'https://img.example.net/c.png' }))
      const ref = { tabId: 412, mediaId: '412:7' }
      const first = (await handlers.preview(ref)) as { type: string; data: string }
      expect(first.type).toBe('thumbnail')
      expect(first.data).toMatch(/^data:image\/png;base64,/)
      await handlers.preview(ref)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://img.example.net/c.png')
      // Another host: no cookie, no media headers.
      expect(JSON.stringify(init.headers)).not.toContain('TOPSECRET')
      expect(JSON.stringify(init.headers)).not.toContain('HEADERSECRET')
    })

    it('fetches subtitle text from the media URL', async () => {
      await deeplink(
        'media',
        mediaPacket({}, { kind: 'subtitle', url: 'https://cdn.example.com/en.vtt' })
      )
      expect(await handlers.preview({ tabId: 412, mediaId: '412:7' })).toEqual({
        type: 'text',
        data: 'WEBVTT',
        truncated: false,
      })
    })

    it('returns null for media without a preview', async () => {
      await deeplink('media', mediaPacket())
      expect(await handlers.preview({ tabId: 412, mediaId: '412:7' })).toBeNull()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('forwards a fetched cover to Download Manager as the thumbnail', async () => {
      await deeplink('media', mediaPacket({}, { coverUrl: 'https://img.example.net/c.png' }))
      const ref = { tabId: 412, mediaId: '412:7' }
      await handlers.preview(ref)
      await handlers.download(ref)
      const payload = vi.mocked(core.extensions.invoke).mock.calls.at(-1)![2] as Record<
        string,
        unknown
      >
      expect(payload.thumbnail).toMatch(/^data:image\/png;base64,/)
    })
  })

  describe('subtitlePreview (format list)', () => {
    let fetchMock: ReturnType<typeof vi.fn>
    const ref = { tabId: 412, mediaId: '412:7' }

    beforeEach(async () => {
      fetchMock = vi.fn(async (url: string) => new Response(`WEBVTT\n\n${url}`))
      vi.stubGlobal('fetch', fetchMock)
      await deeplink('media', mediaPacket())
      await deeplink(
        'media',
        mediaPacket({}, { id: '412:9', kind: 'subtitle', url: 'https://cdn.example.com/tr.srt' })
      )
      vi.mocked(core.extensions.invoke).mockResolvedValueOnce({
        title: 'T',
        formats: [],
        subtitles: [
          { lang: 'en', name: 'English', ext: 'vtt', url: 'https://cdn.example.com/en.vtt' },
        ],
      } as never)
      await handlers.formats(ref)
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('previews a yt-dlp subtitle by language, with the media context', async () => {
      const res = (await handlers.subtitlePreview({ ...ref, key: 'ytdlp:en' })) as { data: string }
      expect(res.data).toBe('WEBVTT\n\nhttps://cdn.example.com/en.vtt')
      const init = fetchMock.mock.calls[0][1] as RequestInit
      // Same host as the media: its cookie goes along.
      expect(JSON.stringify(init.headers)).toContain('TOPSECRET')
    })

    it('previews a page subtitle file', async () => {
      const res = (await handlers.subtitlePreview({ ...ref, key: 'page:412:9' })) as {
        data: string
      }
      expect(res.data).toBe('WEBVTT\n\nhttps://cdn.example.com/tr.srt')
    })

    it('unknown keys give null', async () => {
      expect(await handlers.subtitlePreview({ ...ref, key: 'ytdlp:zz' })).toBeNull()
      expect(await handlers.subtitlePreview({ ...ref, key: 'page:nope' })).toBeNull()
      expect(await handlers.subtitlePreview({ ...ref, key: 'other' })).toBeNull()
    })
  })
})
