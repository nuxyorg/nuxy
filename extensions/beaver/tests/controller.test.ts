// cspell:words WEBVTT
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      openTool: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { BeaverController, REFRESH_MS } from '../controller.ts'
import type { ListResult, MediaRowView, TabView } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function row(id: string, overrides: Partial<MediaRowView> = {}): MediaRowView {
  return {
    id,
    kind: 'hls',
    title: `Video ${id}`,
    host: 'cdn.example.com',
    file: 'master.m3u8',
    quality: '1080p',
    size: null,
    duration: 60,
    isLive: false,
    direct: false,
    started: false,
    variants: 0,
    audioTracks: [],
    hasSeparateAudio: false,
    preview: null,
    subtitles: 0,
    ...overrides,
  }
}

let server: ListResult
let calls: Array<{ channel: string; payload: any }>
let clipboard: string[]

const all = (c: BeaverController): ShellAction[] => flattenShellActions(c.getKeyActions())
/** The first active action for a key (what the shell would run). */
function press(c: BeaverController, key: string, modifiers: string[] = []) {
  const a = all(c).find(
    (x) =>
      x.key === key &&
      [...(x.modifiers ?? [])].sort().join() === [...modifiers].sort().join() &&
      (x.activeOn?.() ?? true)
  )
  if (!a) throw new Error(`no active action for ${modifiers.join('+')}${key}`)
  a.handler!()
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('BeaverController', () => {
  let c: BeaverController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    clipboard = []
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn(async (t: string) => void clipboard.push(t)) },
    })
    const tabs: TabView[] = [
      {
        id: 1,
        title: 'Watch page',
        host: 'example.com',
        browser: 'chrome',
        lastSeen: 0,
        rows: [
          row('a', { audioTracks: ['English', 'Turkish'], preview: 'thumbnail' }),
          row('b', { kind: 'video', direct: true, file: 'clip.mp4' }),
        ],
      },
      {
        id: 2,
        title: 'Other',
        host: 'other.org',
        browser: 'firefox',
        lastSeen: 0,
        rows: [row('c')],
      },
    ]
    server = { tabs, paired: true, keyId: 'abcd1234' }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      switch (channel) {
        case 'list':
          return { success: true, data: server }
        case 'formats':
          return {
            success: true,
            data: {
              title: 'Video a',
              formats: [
                {
                  formatId: 'aud',
                  ext: 'm4a',
                  resolution: 'audio only',
                  filesize: null,
                  note: '',
                  vcodec: 'none',
                  acodec: 'mp4a',
                },
                {
                  formatId: 'vo',
                  ext: 'mp4',
                  resolution: '3840x2160',
                  filesize: null,
                  note: '',
                  vcodec: 'vp9',
                  acodec: 'none',
                },
                {
                  formatId: 'hd',
                  ext: 'mp4',
                  resolution: '1920x1080',
                  filesize: null,
                  note: '',
                  vcodec: 'avc1',
                  acodec: 'mp4a',
                },
                {
                  formatId: 'aud2',
                  ext: 'm4a',
                  resolution: 'audio only',
                  filesize: null,
                  note: 'Turkish',
                  vcodec: 'none',
                  acodec: 'none',
                },
              ],
              subtitles: [
                { key: 'ytdlp:tr', lang: 'tr', name: 'Turkish', ext: 'vtt', source: 'ytdlp' },
                { key: 'ytdlp:en', lang: 'en', name: 'English', ext: 'vtt', source: 'ytdlp' },
                { key: 'page:s1', lang: '', name: 'sub.srt', ext: 'srt', source: 'page' },
              ],
            },
          }
        case 'download':
          return { success: true, data: { jobId: 'j1' } }
        case 'subtitlePreview':
          return {
            success: true,
            data: { type: 'text', data: `WEBVTT ${payload.key}`, truncated: false },
          }
        case 'preview':
          return {
            success: true,
            data: { type: 'thumbnail', data: 'data:image/png;base64,AA==', truncated: false },
          }
        case 'pairing':
          return { success: true, data: { keyId: 'abcd1234', paired: true, code: 'beaver1:CODE' } }
        case 'mediaUrl':
          return { success: true, data: { url: 'https://cdn.example.com/a.m3u8?sig=x' } }
        case 'repair':
          return { success: true, data: { keyId: 'ffff0000', paired: false } }
        case 'remove':
          server = {
            ...server,
            tabs: [{ ...server.tabs[0], rows: server.tabs[0].rows.slice(1) }, server.tabs[1]],
          }
          return { success: true, data: server }
      }
      return { success: false, error: 'unknown' }
    })
    c = new BeaverController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('loads tabs and selects the first media row', () => {
    expect(c.state.loaded).toBe(true)
    expect(c.selectedTab?.id).toBe(1)
    expect(c.selectedRow?.id).toBe('a')
    // List focus rule: nothing is highlighted until ↓ moves focus out of the omnibar.
    expect(c.state.listFocused).toBe(false)
    expect(
      all(c)
        .find((a) => a.id === 'beaver-remove')
        ?.activeOn?.()
    ).toBe(false)
  })

  it('refreshes the list while open', async () => {
    const before = calls.filter((x) => x.channel === 'list').length
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(calls.filter((x) => x.channel === 'list').length).toBe(before + 1)
  })

  it('↑↓ move in the media list, ←→ switch to the tab list', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'ArrowDown')
    expect(c.selectedRow?.id).toBe('b')
    press(c, 'ArrowLeft')
    expect(c.state.focus).toBe('tabs')
    press(c, 'ArrowDown')
    expect(c.selectedTab?.id).toBe(2)
    expect(c.selectedRow?.id).toBe('c')
    press(c, 'Enter')
    expect(c.state.focus).toBe('media')
  })

  it('↑ on the first row hands focus back to the omnibar; typing does too', () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    press(c, 'ArrowDown')
    expect(c.state.listFocused).toBe(true)
    expect(omni).toHaveBeenLastCalledWith('hide')
    press(c, 'ArrowUp')
    expect(c.state.listFocused).toBe(false)
    expect(omni).toHaveBeenLastCalledWith('show')
    press(c, 'ArrowDown')
    c.setQuery('v')
    expect(c.state.listFocused).toBe(false)
    expect(omni).toHaveBeenLastCalledWith('show')
  })

  it('←→ stay with the omnibar caret while text is typed', () => {
    c.setQuery('video')
    expect(() => press(c, 'ArrowLeft')).toThrow()
  })

  it('Enter on a stream loads formats; the first entry is best video+audio', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'formats', payload: { tabId: 1, mediaId: 'a' } })
    expect(c.state.formats?.list.map((f) => f.formatId)).toEqual(['', 'hd', 'vo', 'aud', 'aud2'])
    expect(c.state.formats?.subtitles.map((x) => x.key)).toEqual([
      'ytdlp:tr',
      'ytdlp:en',
      'page:s1',
    ])
    expect(c.state.formats?.list[0].best).toBe(true)
    press(c, 'Enter')
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toEqual({
      tabId: 1,
      mediaId: 'a',
      audioTrack: 0,
    })
    expect(c.state.formats).toBeNull()
  })

  it('Enter on a listed format downloads that format', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    press(c, 'ArrowDown')
    press(c, 'Enter')
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toMatchObject({ formatId: 'hd' })
  })

  it('Space marks a video, several audios and subtitles; Enter downloads them in one file', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    expect(
      all(c)
        .find((a) => a.key === ' ')
        ?.activeOn?.()
    ).toBe(false) // not on "best"
    press(c, 'ArrowDown')
    press(c, 'ArrowDown')
    press(c, ' ') // vo
    press(c, 'ArrowDown')
    press(c, ' ') // aud
    press(c, 'ArrowDown')
    press(c, ' ') // aud2
    press(c, 'ArrowDown')
    expect(c.selectedSubtitle?.lang).toBe('tr') // the cursor moves on into the subtitles
    press(c, ' ') // tr
    press(c, 'ArrowDown')
    press(c, ' ') // en
    press(c, 'ArrowDown')
    press(c, ' ') // page subtitle
    press(c, 'ArrowDown') // stays on the last entry
    expect(c.selectedSubtitle?.key).toBe('page:s1')
    expect(c.state.marks).toEqual({
      video: 'vo',
      audio: ['aud', 'aud2'],
      subtitles: ['ytdlp:tr', 'ytdlp:en', 'page:s1'],
    })
    press(c, 'ArrowUp')
    press(c, 'Enter') // Enter downloads the marks wherever the cursor is
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toMatchObject({
      formatId: 'vo+aud+aud2',
      subtitleLangs: ['tr', 'en'],
      pageSubtitles: ['s1'],
      // Names for Download Manager's part rows.
      partLabels: {
        vo: '3840x2160',
        aud: 'audio only',
        aud2: 'Turkish',
        tr: 'Turkish',
        en: 'English',
      },
    })
  })

  it('the subtitle under the cursor in the format list gets a text preview, once', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    for (let i = 0; i < 5; i++) press(c, 'ArrowDown')
    await settle()
    expect(c.selectedSubtitle?.key).toBe('ytdlp:tr')
    expect(c.subtitlePreviewOf('ytdlp:tr')).toMatchObject({ data: 'WEBVTT ytdlp:tr' })
    press(c, 'ArrowUp')
    press(c, 'ArrowDown')
    await settle()
    expect(calls.filter((x) => x.channel === 'subtitlePreview')).toEqual([
      { channel: 'subtitlePreview', payload: { tabId: 1, mediaId: 'a', key: 'ytdlp:tr' } },
    ])
  })

  it('subtitles alone go with the best format', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    for (let i = 0; i < 5; i++) press(c, 'ArrowDown')
    press(c, ' ') // tr
    press(c, 'Enter')
    await settle()
    const payload = calls.find((x) => x.channel === 'download')?.payload
    expect(payload).toMatchObject({ subtitleLangs: ['tr'] })
    expect(payload.pageSubtitles).toBeUndefined()
    expect(payload.formatId).toBeUndefined()
  })

  it('the format list takes focus from the omnibar, so Space marks there', async () => {
    press(c, 'ArrowDown')
    press(c, 'Enter')
    await settle()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    press(c, 'ArrowDown')
    expect(
      all(c)
        .find((a) => a.key === ' ')
        ?.activeOn?.()
    ).toBe(true)
  })

  it('opens Download Manager once a download has started', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'ArrowDown')
    press(c, 'Enter')
    await settle()
    expect(window.core!.shell!.openTool).toHaveBeenCalledWith('com.nuxy.download-manager')
  })

  it('loads the preview of the selected row once', async () => {
    await settle()
    expect(calls.filter((x) => x.channel === 'preview')).toEqual([
      { channel: 'preview', payload: { tabId: 1, mediaId: 'a' } },
    ])
    expect(c.previewOf({ tabId: 1, mediaId: 'a' })).toMatchObject({ type: 'thumbnail' })
    press(c, 'ArrowDown') // row b has no preview
    press(c, 'ArrowUp')
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(calls.filter((x) => x.channel === 'preview')).toHaveLength(1)
  })

  it('Backspace leaves the format list', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    press(c, 'Backspace')
    expect(c.state.formats).toBeNull()
  })

  it('Enter on a direct file downloads at once', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'ArrowDown')
    press(c, 'Enter')
    await settle()
    expect(calls.map((x) => x.channel)).not.toContain('formats')
    expect(calls.find((x) => x.channel === 'download')?.payload).toEqual({
      tabId: 1,
      mediaId: 'b',
      audioTrack: -1,
    })
    expect(c.isStarting({ tabId: 1, mediaId: 'b' })).toBe(true)
  })

  it('Shift+Enter downloads audio only', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter', ['shift'])
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toMatchObject({ audioOnly: true })
  })

  it('Ctrl+T cycles the audio track, through "none"', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    const ref = { tabId: 1, mediaId: 'a' }
    const r = c.selectedRow!
    expect(c.audioTrackLabel(ref, r)).toBe('English')
    press(c, 't', ['ctrl'])
    expect(c.audioTrackLabel(ref, r)).toBe('Turkish')
    press(c, 't', ['ctrl'])
    expect(c.audioTrackLabel(ref, r)).toBe('none')
    press(c, 't', ['ctrl'])
    expect(c.audioTrackLabel(ref, r)).toBe('English')
  })

  it('Delete removes the selected row', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Delete')
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'remove', payload: { tabId: 1, mediaId: 'a' } })
    expect(c.selectedRow?.id).toBe('b')
  })

  it('Ctrl+C copies the pairing code only on request', async () => {
    expect(calls.some((x) => x.channel === 'pairing')).toBe(false)
    press(c, 'c', ['ctrl'])
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'pairing', payload: { reveal: true } })
    expect(clipboard).toEqual(['beaver1:CODE'])
  })

  it('Ctrl+Shift+C copies the media URL', async () => {
    press(c, 'c', ['ctrl', 'shift'])
    await settle()
    expect(clipboard).toEqual(['https://cdn.example.com/a.m3u8?sig=x'])
  })

  it('re-pair waits for Enter; Delete cancels; both win over list actions', async () => {
    press(c, 'r', ['ctrl'])
    expect(c.state.confirmRepair).toBe(true)
    expect(press(c, 'Delete').id).toBe('beaver-repair-cancel')
    expect(c.state.confirmRepair).toBe(false)
    expect(calls.some((x) => x.channel === 'remove')).toBe(false)

    press(c, 'r', ['ctrl'])
    expect(press(c, 'Enter').id).toBe('beaver-repair-confirm')
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'repair', payload: undefined })
    expect(c.state.keyId).toBe('ffff0000')
    expect(c.state.paired).toBe(false)
  })

  it('the filter narrows tabs and rows', () => {
    c.setQuery('clip')
    expect(c.visibleTabs.map((t) => t.id)).toEqual([1])
    expect(c.selectedRow?.id).toBe('b')
  })

  it('closes the format list when its row disappears', async () => {
    press(c, 'ArrowDown') // ↓ from the omnibar: the first row
    press(c, 'Enter')
    await settle()
    server = { ...server, tabs: [] }
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(c.state.formats).toBeNull()
  })
})
