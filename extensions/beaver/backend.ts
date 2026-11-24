import type { CoreContext, DeeplinkPayload } from '@nuxyorg/extension-sdk'
import type {
  DownloadRequest,
  FormatView,
  ListResult,
  MediaRef,
  PairingResult,
  PreviewResult,
  StoredMedia,
  SubtitleView,
} from './types.ts'
import {
  b64urlDecode,
  b64urlEncode,
  computeKeyId,
  decryptEnvelope,
  generateKey,
  importPairingKey,
  KEY_BYTES,
  pairingCode,
} from './utils/crypto.ts'
import { parseMediaPacket, parseTabClosedPacket } from './utils/packet.ts'
import {
  fetchPreview,
  fetchSubtitlePreview,
  previewHeaders,
  previewTypeOf,
} from './utils/preview.ts'
import { ReplayGuard } from './utils/replay.ts'
import { TabStore } from './utils/tabs.ts'

export const BEAVER_ID = 'com.nuxy.beaver'
const VIDEO_DOWNLOADER_ID = 'com.nuxy.video-downloader'
const PAIRING_FILE = 'pairing.json'
const TABS_FILE = 'tabs.json'
const SWEEP_INTERVAL_MS = 60_000
const PATHS = new Set(['media', 'tab-closed'])
/** Fetched previews kept in memory (by URL); the oldest go first. */
const MAX_CACHED_PREVIEWS = 100
/** Largest cover handed to Download Manager (it stores the queue on disk). */
const MAX_FORWARDED_THUMBNAIL = 500_000

interface StoredPairing {
  key: string
  keyId: string
  createdAt: number
  pairedAt: number | null
}

interface Pairing extends StoredPairing {
  raw: Uint8Array
  cryptoKey: CryptoKey
}

async function createPairing(): Promise<StoredPairing> {
  const raw = generateKey()
  return {
    key: b64urlEncode(raw),
    keyId: await computeKeyId(raw),
    createdAt: Date.now(),
    pairedAt: null,
  }
}

async function toPairing(stored: StoredPairing): Promise<Pairing | null> {
  const raw = typeof stored?.key === 'string' ? b64urlDecode(stored.key) : null
  if (!raw || raw.length !== KEY_BYTES) return null
  return {
    ...stored,
    keyId: await computeKeyId(raw),
    pairedAt: typeof stored.pairedAt === 'number' ? stored.pairedAt : null,
    raw,
    cryptoKey: await importPairingKey(raw),
  }
}

function replayReason(verdict: 'stale' | 'replay'): string {
  return verdict === 'stale' ? 'timestamp out of range' : 'replayed'
}

/** Last path segment of a URL (decoded). */
function fileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
  } catch {
    return ''
  }
}

function asRef(payload: unknown): MediaRef {
  const p = payload as Partial<MediaRef> | null
  if (!p || typeof p.tabId !== 'number' || typeof p.mediaId !== 'string') {
    throw new Error('Invalid media reference')
  }
  return { tabId: p.tabId, mediaId: p.mediaId }
}

/** Request context forwarded to video-downloader (secrets stay in the backend until here). */
function requestContext(m: StoredMedia) {
  return {
    referer: m.referer ?? undefined,
    origin: m.origin ?? undefined,
    userAgent: m.userAgent ?? undefined,
    headers: m.headers,
    ...(m.cookie && m.cookieDomain ? { cookies: m.cookie, cookieDomain: m.cookieDomain } : {}),
  }
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'beaver' })

  const store = new TabStore()
  const replay = new ReplayGuard()
  let pairing: Pairing | null = null

  async function savePairing(p: Pairing): Promise<void> {
    const { key, keyId, createdAt, pairedAt } = p
    await core.storage.write<StoredPairing>(PAIRING_FILE, { key, keyId, createdAt, pairedAt })
  }

  async function newPairing(): Promise<Pairing> {
    const p = (await toPairing(await createPairing()))!
    await savePairing(p)
    return p
  }

  /** Writes tab snapshot after every mutation; writes run in order. */
  let savingTabs: Promise<void> = Promise.resolve()
  function persistTabs(): Promise<void> {
    savingTabs = savingTabs
      .then(() => core.storage.write(TABS_FILE, store.snapshot()))
      .catch((err) =>
        core.logger.warn(
          'Failed to persist Beaver tabs',
          err instanceof Error ? err.message : String(err)
        )
      )
    return savingTabs
  }

  const ready: Promise<Pairing> = (async () => {
    const stored = await core.storage.read<StoredPairing>(PAIRING_FILE).catch(() => null)
    pairing = (stored && (await toPairing(stored))) || (await newPairing())
    const tabs = await core.storage.read<unknown>(TABS_FILE).catch(() => null)
    const kept = store.restore(tabs, Date.now())
    if (kept > 0) core.logger.silly(`Beaver restored ${kept} tab(s) from storage`)
    // Drop expired entries that were still on disk.
    if (store.sweep(Date.now()) > 0) await persistTabs()
    return pairing
  })()

  /** The pairing in effect now (after a re-pair, the new one). */
  async function current(): Promise<Pairing> {
    await ready
    return pairing!
  }

  function reject(path: string, reason: string): void {
    core.logger.warn(`Rejected Beaver packet (${path}): ${reason}`)
  }

  async function handleBackground(payload: DeeplinkPayload): Promise<void> {
    const { path, query } = payload
    if (!PATHS.has(path)) return
    const p = await current()
    if (query.k !== p.keyId) return reject(path, 'unknown key')
    if (typeof query.d !== 'string' || !query.d) return reject(path, 'missing data')

    const opened = await decryptEnvelope(p.cryptoKey, path, query.d)
    if (!opened) return reject(path, 'decrypt/auth failed')

    let json: unknown
    try {
      json = JSON.parse(opened.plaintext)
    } catch {
      return reject(path, 'not JSON')
    }
    const now = Date.now()
    if (path === 'media') {
      const parsed = parseMediaPacket(json)
      if (!parsed.ok) return reject(path, `invalid packet (${parsed.error})`)
      const verdict = replay.check(opened.iv, parsed.packet.ts, now)
      if (verdict !== 'ok') return reject(path, replayReason(verdict))
      store.applyMedia(parsed.packet, now)
    } else {
      const parsed = parseTabClosedPacket(json)
      if (!parsed.ok) return reject(path, `invalid packet (${parsed.error})`)
      const verdict = replay.check(opened.iv, parsed.packet.ts, now)
      if (verdict !== 'ok') return reject(path, replayReason(verdict))
      store.closeTab(parsed.packet.tab.id)
    }
    await persistTabs()

    // The current key is still the one this packet used (no re-pair meanwhile).
    if (pairing === p && p.pairedAt === null) {
      p.pairedAt = now
      await savePairing(p)
    }
    core.logger.silly(`Beaver packet (${path}) accepted`)
  }

  // Packets are handled one after another, in arrival order (media before its
  // tab-closed). IPC answers wait for the queue, so they reflect every packet
  // received so far.
  let queue: Promise<void> = Promise.resolve()
  core.deeplinks.onBackground((payload) => {
    queue = queue
      .then(() => handleBackground(payload))
      .catch((err) =>
        core.logger.error(
          `Beaver packet (${payload.path}) failed`,
          err instanceof Error ? err.message : String(err)
        )
      )
  })

  setInterval(() => {
    if (store.sweep(Date.now()) > 0) void persistTabs()
  }, SWEEP_INTERVAL_MS)

  async function listResult(): Promise<ListResult> {
    await queue
    const p = await current()
    return { tabs: store.view(), paired: p.pairedAt !== null, keyId: p.keyId }
  }

  async function media(ref: MediaRef): Promise<StoredMedia> {
    await queue
    const m = store.get(ref.tabId, ref.mediaId)
    if (!m) throw new Error(core.i18n.t('errors.gone'))
    return m
  }

  /**
   * The kernel broker resolves `core.extensions.invoke` with the target's
   * return value and rejects on failure (despite the `IpcResult` type), so
   * both shapes are accepted here.
   */
  async function callDownloader<T>(channel: string, payload: unknown): Promise<T> {
    const res = (await core.extensions.invoke(VIDEO_DOWNLOADER_ID, channel, payload)) as unknown
    if (
      res &&
      typeof res === 'object' &&
      typeof (res as { success?: unknown }).success === 'boolean'
    ) {
      const r = res as { success: boolean; data?: unknown; error?: string }
      if (!r.success) throw new Error(r.error || core.i18n.t('errors.downloader'))
      return r.data as T
    }
    if (res === undefined || res === null) throw new Error(core.i18n.t('errors.downloader'))
    return res as T
  }

  const previews = new Map<string, Promise<PreviewResult | null>>()

  /** URL of the row's preview (the image or text itself, else its cover). */
  function previewUrl(m: StoredMedia): string | null {
    const type = previewTypeOf(m)
    if (!type) return null
    return type === 'thumbnail' ? m.coverUrl : m.url
  }

  /** Fetches (once, cached by URL) a preview of `url` with the context of `m`. */
  function cachedPreview(
    url: string,
    load: () => Promise<PreviewResult | null>
  ): Promise<PreviewResult | null> {
    let pending = previews.get(url)
    if (!pending) {
      pending = load()
      previews.set(url, pending)
      while (previews.size > MAX_CACHED_PREVIEWS) {
        previews.delete(previews.keys().next().value as string)
      }
    }
    return pending
  }

  function preview(m: StoredMedia): Promise<PreviewResult | null> {
    const type = previewTypeOf(m)
    const url = previewUrl(m)
    if (!type || !url) return Promise.resolve(null)
    const headersFor = (u: string) => previewHeaders(m, u)
    return cachedPreview(url, () =>
      // Subtitles may be HLS playlists: their first segment is what is worth showing.
      m.kind === 'subtitle'
        ? fetchSubtitlePreview(fetch, url, headersFor)
        : fetchPreview(fetch, url, headersFor(url), type)
    )
  }

  /** yt-dlp subtitle URLs per media row (`tabId:mediaId` → lang → URL); backend only. */
  const subtitleUrls = new Map<string, Map<string, string>>()

  /** An already fetched image preview small enough for Download Manager. */
  async function cachedThumbnail(m: StoredMedia): Promise<string | undefined> {
    const url = previewUrl(m)
    const res = url ? await previews.get(url) : null
    if (!res || res.type === 'text' || res.data.length > MAX_FORWARDED_THUMBNAIL) return undefined
    return res.data
  }

  core.ipc.handle('list', async (): Promise<ListResult> => listResult())

  core.ipc.handle('pairing', async (payload: unknown): Promise<PairingResult> => {
    await queue
    const p = await current()
    const reveal = (payload as { reveal?: boolean } | null)?.reveal === true
    return {
      keyId: p.keyId,
      paired: p.pairedAt !== null,
      ...(reveal ? { code: pairingCode(p.raw) } : {}),
    }
  })

  core.ipc.handle('repair', async (): Promise<PairingResult> => {
    await queue
    await ready
    pairing = await newPairing()
    core.logger.info(`Beaver re-paired (key ${pairing.keyId})`)
    return { keyId: pairing.keyId, paired: false }
  })

  core.ipc.handle('formats', async (payload: unknown) => {
    const m = await media(asRef(payload))
    const data = await callDownloader<{
      title: string
      formats: FormatView[]
      subtitles?: Array<Pick<SubtitleView, 'lang' | 'name' | 'ext'> & { url?: string }>
    }>('getFormats', { url: m.url, ...requestContext(m) })
    const ref = asRef(payload)
    // Kept here for previews; the frontend gets no URL.
    subtitleUrls.set(
      `${ref.tabId}:${ref.mediaId}`,
      new Map((data.subtitles ?? []).flatMap((s) => (s.url ? [[s.lang, s.url]] : [])))
    )
    while (subtitleUrls.size > MAX_CACHED_PREVIEWS) {
      subtitleUrls.delete(subtitleUrls.keys().next().value as string)
    }
    // What yt-dlp found in the stream, then the subtitle files the page loaded.
    const subtitles: SubtitleView[] = [
      ...(data.subtitles ?? []).map(({ lang, name, ext }) => ({
        lang,
        name,
        ext,
        key: `ytdlp:${lang}`,
        source: 'ytdlp' as const,
      })),
      ...store.pageSubtitles(ref.tabId).map((p) => ({
        key: `page:${p.mediaId}`,
        lang: '',
        name: p.name,
        ext: /\.([A-Za-z0-9]+)$/.exec(p.name)?.[1]?.toLowerCase() ?? '',
        source: 'page' as const,
      })),
    ]
    return { title: data.title, formats: data.formats, subtitles }
  })

  core.ipc.handle('download', async (payload: unknown): Promise<{ jobId: string }> => {
    const ref = asRef(payload)
    const req = payload as DownloadRequest
    const m = await media(ref)
    const tab = store.tab(ref.tabId)
    const track = typeof req.audioTrack === 'number' ? req.audioTrack : null
    const chosenAudio =
      track === -1
        ? undefined
        : track !== null
          ? m.audioOptions[track]?.url
          : (m.audioUrl ?? m.audioOptions[0]?.url ?? undefined)
    const audioOnly = req.audioOnly === true
    const formatId = typeof req.formatId === 'string' && req.formatId ? req.formatId : undefined
    const subtitleLangs = Array.isArray(req.subtitleLangs)
      ? req.subtitleLangs.filter((l): l is string => typeof l === 'string' && l.length > 0)
      : []
    // Marked formats (`video+audio+…`) or subtitles: yt-dlp merges everything
    // into one file, so no separately downloaded audio on top.
    const merged = (formatId?.includes('+') ?? false) || subtitleLangs.length > 0
    // Page subtitle files of the same tab, by media id; unknown ids are skipped.
    const subtitleUrls = (Array.isArray(req.pageSubtitles) ? req.pageSubtitles : [])
      .map((id) => (typeof id === 'string' ? store.get(ref.tabId, id) : undefined))
      .filter((s): s is StoredMedia => !!s && s.kind === 'subtitle')
      .map((s) => ({ url: s.url, name: s.group?.label || fileName(s.url) || s.id }))
    const partLabels =
      req.partLabels && typeof req.partLabels === 'object' && !Array.isArray(req.partLabels)
        ? req.partLabels
        : undefined
    const thumbnail = await cachedThumbnail(m)
    const result = await callDownloader<{ jobId: string }>('downloadMedia', {
      url: audioOnly && chosenAudio ? chosenAudio : m.url,
      audioUrl: audioOnly || merged ? undefined : chosenAudio,
      audioOnly,
      formatId,
      ...(subtitleLangs.length && !audioOnly ? { subtitleLangs } : {}),
      ...(subtitleUrls.length && !audioOnly ? { subtitleUrls } : {}),
      ...(partLabels ? { partLabels } : {}),
      fileName: m.title || tab?.title || undefined,
      ...(thumbnail ? { thumbnail } : {}),
      ...requestContext(m),
    })
    store.markStarted(ref.tabId, ref.mediaId)
    await persistTabs()
    return result
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<ListResult> => {
    const ref = asRef(payload)
    await queue
    store.remove(ref.tabId, ref.mediaId)
    await persistTabs()
    return listResult()
  })

  core.ipc.handle(
    'preview',
    async (payload: unknown): Promise<PreviewResult | null> => preview(await media(asRef(payload)))
  )

  /** Preview of a subtitle in the format list (`SubtitleView.key`) of a media row. */
  core.ipc.handle('subtitlePreview', async (payload: unknown): Promise<PreviewResult | null> => {
    const ref = asRef(payload)
    const key = (payload as { key?: unknown }).key
    if (typeof key !== 'string') return null
    const m = await media(ref)
    if (key.startsWith('page:')) {
      const sub = store.get(ref.tabId, key.slice('page:'.length))
      return sub?.kind === 'subtitle' ? preview(sub) : null
    }
    if (key.startsWith('ytdlp:')) {
      const url = subtitleUrls.get(`${ref.tabId}:${ref.mediaId}`)?.get(key.slice('ytdlp:'.length))
      if (!url) return null
      return cachedPreview(url, () => fetchSubtitlePreview(fetch, url, (u) => previewHeaders(m, u)))
    }
    return null
  })

  core.ipc.handle('mediaUrl', async (payload: unknown) => ({
    url: (await media(asRef(payload))).url,
  }))
}
