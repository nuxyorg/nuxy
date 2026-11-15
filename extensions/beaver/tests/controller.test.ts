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
          row('a', { audioTracks: ['English', 'Turkish'] }),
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
                  formatId: 'hd',
                  ext: 'mp4',
                  resolution: '1920x1080',
                  filesize: null,
                  note: '',
                  vcodec: 'avc1',
                  acodec: 'mp4a',
                },
              ],
            },
          }
        case 'download':
          return { success: true, data: { jobId: 'j1' } }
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
  })

  it('refreshes the list while open', async () => {
    const before = calls.filter((x) => x.channel === 'list').length
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(calls.filter((x) => x.channel === 'list').length).toBe(before + 1)
  })

  it('↑↓ move in the media list, ←→ switch to the tab list', async () => {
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

  it('←→ stay with the omnibar caret while text is typed', () => {
    c.setQuery('video')
    expect(() => press(c, 'ArrowLeft')).toThrow()
  })

  it('Enter on a stream loads formats, Enter again downloads the chosen format', async () => {
    press(c, 'Enter')
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'formats', payload: { tabId: 1, mediaId: 'a' } })
    expect(c.state.formats?.list.map((f) => f.formatId)).toEqual(['hd', 'aud'])
    press(c, 'Enter')
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toEqual({
      tabId: 1,
      mediaId: 'a',
      formatId: 'hd',
      audioTrack: 0,
    })
    expect(c.state.formats).toBeNull()
  })

  it('Backspace leaves the format list', async () => {
    press(c, 'Enter')
    await settle()
    press(c, 'Backspace')
    expect(c.state.formats).toBeNull()
  })

  it('Enter on a direct file downloads at once', async () => {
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
    press(c, 'Enter', ['shift'])
    await settle()
    expect(calls.find((x) => x.channel === 'download')?.payload).toMatchObject({ audioOnly: true })
  })

  it('Ctrl+T cycles the audio track, through "none"', async () => {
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
    press(c, 'Enter')
    await settle()
    server = { ...server, tabs: [] }
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(c.state.formats).toBeNull()
  })
})
