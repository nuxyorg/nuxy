import type { CoreContext } from '@nuxyorg/extension-sdk'
import { createQbitClient, type AddResult } from './utils/qbit-client.ts'
import { probeQbitStatus } from './utils/get-status.ts'
import { canonicalizeMagnet, isTorrentTarget } from './utils/torrent-link.ts'
import { parseConfirmMode, type ConfirmMode } from './utils/confirm.ts'
import { normalizeRateLimit } from './utils/rate-limit.ts'
import type {
  AddTorrentPayload,
  CopyMagnetPayload,
  CopySavePathPayload,
  GlobalLimits,
  OpenSavePathPayload,
  QbitCredentials,
  QbitStatusResult,
  RateLimits,
  RemoveTorrentPayload,
  SetTorrentLimitsPayload,
  TorrentHashPayload,
  TorrentItem,
} from './types.ts'

function magnetUriFromHash(hash: string, name: string): string {
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(name)}`
}

/** Bytes/s limits from the frontend: whole numbers ≥ 0, or left out. */
function readLimits(payload: unknown): RateLimits {
  const { dl, up } = (payload ?? {}) as RateLimits
  for (const value of [dl, up]) {
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error('Invalid speed limit')
    }
  }
  return { dl, up }
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'qbittorrent' })

  async function getCredentials(): Promise<QbitCredentials> {
    const host = (await core.settings.read<string>('host')) ?? 'http://localhost:8080'
    if (!host.trim()) throw new Error('qBittorrent Web UI address is not configured')

    const authMethod =
      (await core.settings.read<QbitCredentials['authMethod']>('authMethod')) ?? 'credentials'
    const username = (await core.settings.read<string>('username')) ?? ''
    const password = (await core.settings.read<string>('password')) ?? ''
    const apiKey = (await core.settings.read<string>('apiKey')) ?? ''
    return { host, authMethod, username, password, apiKey }
  }

  const client = createQbitClient(getCredentials)

  core.ipc.handle(
    'getStatus',
    async (): Promise<QbitStatusResult> => {
      return probeQbitStatus(getCredentials, () => client.list())
    },
    { expose: 'public' }
  )

  core.ipc.handle('list', async (): Promise<TorrentItem[]> => {
    const torrents = await client.list()
    return torrents.map((t) => ({
      hash: t.hash,
      name: t.name,
      size: t.size,
      progress: t.progress,
      dlspeed: t.dlspeed,
      upspeed: t.upspeed,
      eta: t.eta,
      state: t.state,
      category: t.category,
      tags: t.tags,
      savePath: t.save_path,
      magnetUri:
        t.magnet_uri && t.magnet_uri.length > 0 ? t.magnet_uri : magnetUriFromHash(t.hash, t.name),
      dlLimit: normalizeRateLimit(t.dl_limit),
      upLimit: normalizeRateLimit(t.up_limit),
    }))
  })

  // Private: the tool asks before adding a torrent opened by a deeplink (see utils/confirm.ts).
  core.ipc.handle('getConfirmMode', async (): Promise<ConfirmMode> => {
    return parseConfirmMode(await core.settings.read<string>('confirmDeeplinks'))
  })

  core.ipc.handle(
    'add',
    async (payload: unknown): Promise<AddResult> => {
      const { url } = payload as AddTorrentPayload
      // Public channel: one magnet / .torrent link per call, nothing else.
      if (typeof url !== 'string' || !isTorrentTarget(url)) {
        throw new Error(core.i18n.t('add.invalidLink'))
      }
      // Browsers may emit magnet://…; qBittorrent expects magnet:?…
      const target = canonicalizeMagnet(url) ?? url
      const result = await client.add(target)
      core.logger.info(
        result === 'existing'
          ? `Torrent already in qBittorrent: ${target}`
          : `Added torrent: ${target}`
      )
      return result
    },
    { expose: 'public' }
  )

  core.ipc.handle('pause', async (payload: unknown): Promise<void> => {
    const { hash } = payload as TorrentHashPayload
    await client.pause([hash])
  })

  core.ipc.handle('resume', async (payload: unknown): Promise<void> => {
    const { hash } = payload as TorrentHashPayload
    await client.resume([hash])
  })

  core.ipc.handle('recheck', async (payload: unknown): Promise<void> => {
    const { hash } = payload as TorrentHashPayload
    await client.recheck([hash])
  })

  core.ipc.handle('reannounce', async (payload: unknown): Promise<void> => {
    const { hash } = payload as TorrentHashPayload
    await client.reannounce([hash])
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<void> => {
    const { hash, deleteFiles } = payload as RemoveTorrentPayload
    await client.remove([hash], deleteFiles)
    core.logger.info(`Removed torrent ${hash} (deleteFiles=${deleteFiles})`)
  })

  core.ipc.handle('copyMagnet', async (payload: unknown): Promise<void> => {
    const { magnetUri } = payload as CopyMagnetPayload
    await core.clipboard.writeText(magnetUri)
  })

  core.ipc.handle('copySavePath', async (payload: unknown): Promise<void> => {
    const { savePath } = payload as CopySavePathPayload
    await core.clipboard.writeText(savePath)
  })

  core.ipc.handle('openSavePath', async (payload: unknown): Promise<void> => {
    const { savePath } = payload as OpenSavePathPayload
    if (!savePath.trim()) throw new Error('No save path to open')
    await core.shell.open(savePath)
  })

  core.ipc.handle('setTorrentLimits', async (payload: unknown): Promise<void> => {
    const { hash } = (payload ?? {}) as SetTorrentLimitsPayload
    const limits = readLimits(payload)
    if (typeof hash !== 'string' || !hash.trim()) throw new Error('No torrent to limit')
    await client.setTorrentLimits([hash], limits)
  })

  core.ipc.handle('getGlobalLimits', async (): Promise<GlobalLimits> => {
    return client.getGlobalLimits()
  })

  core.ipc.handle('setGlobalLimits', async (payload: unknown): Promise<void> => {
    await client.setGlobalLimits(readLimits(payload))
  })
}
