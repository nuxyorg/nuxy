import type { TorrentClientStatus } from './resolve-ready-client.ts'

export interface TorrentHandoffResult {
  ok: true
  via: 'torrent-client' | 'download-manager'
}

export interface TorrentHandoffFailure {
  ok: false
  error: string
  via?: 'torrent-client' | 'download-manager'
}

export type TorrentHandoffOutcome = TorrentHandoffResult | TorrentHandoffFailure

const CALLER_EXT_ID = 'com.nuxy.nyaa'
const TORRENT_CLIENT_EXT_ID = 'com.nuxy.qbittorrent'
const TORRENT_CLIENT_DEEPLINK_HOST = 'qbittorrent'
const DOWNLOAD_MANAGER_DEEPLINK_HOST = 'download-manager'
const NYAA_TORRENT_BASE = 'https://nyaa.si/download'

function torrentFileUrl(id: string): string {
  return `${NYAA_TORRENT_BASE}/${id}.torrent`
}

function torrentFileName(id: string): string {
  return `${id}.torrent`
}

function buildAddDeeplink(url: string): string {
  return `nuxy://${TORRENT_CLIENT_DEEPLINK_HOST}/add?url=${encodeURIComponent(url)}`
}

function buildDownloadManagerAddDeeplink(id: string): string {
  const url = torrentFileUrl(id)
  const fileName = torrentFileName(id)
  return `nuxy://${DOWNLOAD_MANAGER_DEEPLINK_HOST}/add?url=${encodeURIComponent(url)}&fileName=${encodeURIComponent(fileName)}`
}

async function ipcInvoke<T>(
  extId: string,
  channel: string,
  payload?: unknown
): Promise<{ success: boolean; data?: T; error?: string }> {
  const res = (await window.core.ipc.invoke(extId, channel, payload, {
    callerExtId: CALLER_EXT_ID,
  })) as {
    success: boolean
    data?: T
    error?: string
  } | null
  return res ?? { success: false, error: 'IPC call failed' }
}

/** One `add?urls=…&fileNames=…` deeplink for several files (newline-separated, aligned). */
function buildDownloadManagerBatchDeeplink(ids: string[]): string {
  const urls = ids.map(torrentFileUrl).join('\n')
  const names = ids.map(torrentFileName).join('\n')
  return `nuxy://${DOWNLOAD_MANAGER_DEEPLINK_HOST}/add?urls=${encodeURIComponent(urls)}&fileNames=${encodeURIComponent(names)}`
}

async function dispatchDeeplink(url: string): Promise<{ ok: boolean; error?: string }> {
  const dispatch = window.core?.deeplink?.dispatch
  if (!dispatch) {
    return { ok: false, error: 'Deeplink dispatch is unavailable' }
  }
  return dispatch(url)
}

async function openViaDownloadManager(id: string): Promise<TorrentHandoffOutcome> {
  const result = await dispatchDeeplink(buildDownloadManagerAddDeeplink(id))
  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'Failed to open Download Manager',
      via: 'download-manager',
    }
  }
  return { ok: true, via: 'download-manager' }
}

async function openManyViaDownloadManager(ids: string[]): Promise<TorrentHandoffOutcome> {
  if (ids.length === 0) return { ok: true, via: 'download-manager' }
  if (ids.length === 1) return openViaDownloadManager(ids[0]!)

  // One batch deeplink: links fired back to back race the Download Manager
  // mount (the tool host hands only the latest path to a freshly loaded tool).
  const result = await dispatchDeeplink(buildDownloadManagerBatchDeeplink(ids))
  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'Failed to open Download Manager',
      via: 'download-manager',
    }
  }
  return { ok: true, via: 'download-manager' }
}

export async function isTorrentClientReady(): Promise<boolean> {
  const statusRes = await ipcInvoke<TorrentClientStatus>(TORRENT_CLIENT_EXT_ID, 'getStatus', {})
  if (!statusRes.success) return false
  return statusRes.data?.state === 'ready'
}

async function addViaTorrentClientBackend(url: string): Promise<TorrentHandoffOutcome> {
  const addRes = await ipcInvoke(TORRENT_CLIENT_EXT_ID, 'add', { url })
  if (!addRes.success) {
    return {
      ok: false,
      error: addRes.error ?? 'Failed to add torrent',
      via: 'torrent-client',
    }
  }
  return { ok: true, via: 'torrent-client' }
}

async function addViaTorrentClientDeeplink(url: string): Promise<TorrentHandoffOutcome> {
  const result = await dispatchDeeplink(buildAddDeeplink(url))
  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'Failed to open torrent client',
      via: 'torrent-client',
    }
  }

  return { ok: true, via: 'torrent-client' }
}

export async function handoffTorrent(id: string, url: string): Promise<TorrentHandoffOutcome> {
  if (!(await isTorrentClientReady())) {
    return {
      ok: false,
      error: 'Torrent client is not ready',
      via: 'torrent-client',
    }
  }

  const result = await addViaTorrentClientDeeplink(url)
  if (result.ok) return result

  return {
    ok: false,
    error: result.error ?? 'Failed to open torrent client',
    via: 'torrent-client',
  }
}

export async function handoffTorrents(
  items: Array<{ id: string; url: string }>
): Promise<TorrentHandoffOutcome> {
  if (items.length === 0) return { ok: true, via: 'download-manager' }

  if (!(await isTorrentClientReady())) {
    return openManyViaDownloadManager(items.map((i) => i.id))
  }

  for (let i = 0; i < items.length; i++) {
    const result =
      i === 0
        ? await addViaTorrentClientDeeplink(items[i]!.url)
        : await addViaTorrentClientBackend(items[i]!.url)
    if (!result.ok) {
      // Earlier items already reached qBittorrent; queue only the rest.
      return openManyViaDownloadManager(items.slice(i).map((item) => item.id))
    }
  }

  return { ok: true, via: 'torrent-client' }
}

export async function downloadTorrentViaDownloadManager(
  id: string
): Promise<TorrentHandoffOutcome> {
  return openViaDownloadManager(id)
}

export async function downloadTorrentsViaDownloadManager(
  ids: string[]
): Promise<TorrentHandoffOutcome> {
  return openManyViaDownloadManager(ids)
}
