import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setupDomGlobals } from '@nuxyorg/extension-sdk/testing'
import {
  handoffTorrent,
  handoffTorrents,
  downloadTorrentViaDownloadManager,
} from '../utils/torrent-handoff.ts'

const dispatch = vi.fn()

setupDomGlobals({
  ipc: { invoke: vi.fn() },
  deeplink: { dispatch },
})

const QBIT_ID = 'com.nuxy.qbittorrent'
const NYAA_ID = 'com.nuxy.nyaa'
const MAGNET = 'magnet:?xt=urn:btih:abc'
const BATCH_1_2 = `nuxy://download-manager/add?urls=${encodeURIComponent(
  'https://nyaa.si/download/1.torrent\nhttps://nyaa.si/download/2.torrent'
)}&fileNames=${encodeURIComponent('1.torrent\n2.torrent')}`

describe('handoffTorrent', () => {
  beforeEach(() => {
    vi.mocked(window.core.ipc.invoke).mockReset()
    dispatch.mockReset()
  })

  it('checks getStatus and dispatches deeplink when qBittorrent is ready', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return { success: true, data: { state: 'ready', host: 'http://localhost:8080' } }
      }
      return { success: false, error: 'unexpected' }
    })
    dispatch.mockResolvedValue({ ok: true })

    const result = await handoffTorrent('123', MAGNET)

    expect(result).toEqual({ ok: true, via: 'torrent-client' })
    expect(window.core.ipc.invoke).toHaveBeenCalledWith(
      QBIT_ID,
      'getStatus',
      {},
      { callerExtId: NYAA_ID }
    )
    expect(dispatch).toHaveBeenCalledWith(
      `nuxy://qbittorrent/add?url=${encodeURIComponent(MAGNET)}`
    )
  })

  it('returns failure when qBittorrent is not ready', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return {
          success: true,
          data: { state: 'unreachable', message: 'fetch failed' },
        }
      }
      return { success: false, error: 'unexpected' }
    })

    const result = await handoffTorrent('123', MAGNET)

    expect(result).toEqual({
      ok: false,
      error: 'Torrent client is not ready',
      via: 'torrent-client',
    })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('returns failure when deeplink dispatch fails', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return { success: true, data: { state: 'ready' } }
      }
      return { success: false, error: 'unexpected' }
    })
    dispatch.mockResolvedValue({ ok: false, error: 'unknown-extension' })

    const result = await handoffTorrent('123', MAGNET)

    expect(result).toEqual({
      ok: false,
      error: 'unknown-extension',
      via: 'torrent-client',
    })
    expect(dispatch).toHaveBeenCalledOnce()
  })
})

describe('downloadTorrentViaDownloadManager', () => {
  beforeEach(() => {
    vi.mocked(window.core.ipc.invoke).mockReset()
    dispatch.mockReset()
  })

  it('hands the .torrent file to Download Manager like Video Downloader', async () => {
    dispatch.mockResolvedValue({ ok: true })

    const result = await downloadTorrentViaDownloadManager('123')

    expect(result).toEqual({ ok: true, via: 'download-manager' })
    expect(dispatch).toHaveBeenCalledWith(
      `nuxy://download-manager/add?url=${encodeURIComponent('https://nyaa.si/download/123.torrent')}&fileName=${encodeURIComponent('123.torrent')}`
    )
    expect(window.core.ipc.invoke).not.toHaveBeenCalled()
  })

  it('returns failure when Download Manager deeplink dispatch fails', async () => {
    dispatch.mockResolvedValue({ ok: false, error: 'unknown-extension' })

    const result = await downloadTorrentViaDownloadManager('123')

    expect(result).toEqual({
      ok: false,
      error: 'unknown-extension',
      via: 'download-manager',
    })
  })
})

describe('handoffTorrents', () => {
  beforeEach(() => {
    vi.mocked(window.core.ipc.invoke).mockReset()
    dispatch.mockReset()
  })

  it('queues .torrent files in Download Manager when qBittorrent is not ready', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return { success: true, data: { state: 'unreachable', message: 'fetch failed' } }
      }
      return { success: false, error: 'unexpected' }
    })
    dispatch.mockResolvedValue({ ok: true })

    const result = await handoffTorrents([
      { id: '1', url: 'magnet:one' },
      { id: '2', url: 'magnet:two' },
    ])

    expect(result).toEqual({ ok: true, via: 'download-manager' })
    // One batch deeplink: separate links race the Download Manager mount and get lost.
    expect(dispatch).toHaveBeenCalledOnce()
    expect(dispatch).toHaveBeenCalledWith(BATCH_1_2)
  })

  it('deeplinks the first torrent and adds the rest via IPC when qBittorrent is ready', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return { success: true, data: { state: 'ready' } }
      }
      if (extId === QBIT_ID && channel === 'add') {
        return { success: true }
      }
      return { success: false, error: 'unexpected' }
    })
    dispatch.mockResolvedValue({ ok: true })

    const result = await handoffTorrents([
      { id: '1', url: 'magnet:one' },
      { id: '2', url: 'magnet:two' },
    ])

    expect(result).toEqual({ ok: true, via: 'torrent-client' })
    expect(dispatch).toHaveBeenCalledOnce()
    expect(window.core.ipc.invoke).toHaveBeenCalledWith(
      QBIT_ID,
      'add',
      { url: 'magnet:two' },
      { callerExtId: NYAA_ID }
    )
  })
  it('queues only the torrents qBittorrent did not take when it fails midway', async () => {
    vi.mocked(window.core.ipc.invoke).mockImplementation(async (extId, channel, payload) => {
      if (extId === QBIT_ID && channel === 'getStatus') {
        return { success: true, data: { state: 'ready' } }
      }
      if (extId === QBIT_ID && channel === 'add') {
        const url = (payload as { url: string }).url
        return url === 'magnet:two' ? { success: true } : { success: false, error: 'boom' }
      }
      return { success: false, error: 'unexpected' }
    })
    dispatch.mockResolvedValue({ ok: true })

    const result = await handoffTorrents([
      { id: '1', url: 'magnet:one' },
      { id: '2', url: 'magnet:two' },
      { id: '3', url: 'magnet:three' },
    ])

    expect(result).toEqual({ ok: true, via: 'download-manager' })
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch).toHaveBeenLastCalledWith(
      `nuxy://download-manager/add?url=${encodeURIComponent('https://nyaa.si/download/3.torrent')}&fileName=${encodeURIComponent('3.torrent')}`
    )
  })
})
