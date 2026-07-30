import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  SearchMetaPayload,
  GetSeriesEpisodesPayload,
  GetStreamsPayload,
  CopyTextPayload,
  OpenExternalPayload,
  ToggleFavoritePayload,
  ToggleFavoriteResult,
  AddRecentPayload,
  AddRecentResult,
  MetaResult,
  EpisodeResult,
  StreamResult,
} from './types.ts'
import {
  buildSearchUrl,
  buildSeriesMetaUrl,
  buildStreamUrl,
  buildMetaUrl,
  mergeByRank,
  mergeStreams,
  parseAddonUrls,
  parseMetaSearch,
  parseSeriesEpisodes,
  parseSingleMeta,
  parseStreams,
  addonLabelFromBase,
} from './utils/stremio-api.ts'
import { normalizeEnterActionPriority } from './utils/enter-action-priority.ts'
import type { EnterAction } from './utils/enter-action-options.ts'
import { parseFavorites, toggleFavorite } from './utils/favorites.ts'
import { parseRecents, touchRecent } from './utils/recents.ts'
import { parseDirectMetaId } from './utils/imdb-id.ts'

const FAVORITES_FILE = 'favorites.json'
const RECENTS_FILE = 'recents.json'

const DEFAULT_CINEMETA = 'https://v3-cinemeta.strem.io'
const USER_AGENT = 'Mozilla/5.0 (compatible; NuxyApp/1.0)'

export interface ActionSettings {
  enterActionPriority: EnterAction[]
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'stremio' })

  let searchController: AbortController | null = null

  const readAddonBases = async (): Promise<string[]> =>
    parseAddonUrls(await core.settings.read<unknown>('addonUrl'))
  const readCinemeta = async (): Promise<string> =>
    (await core.settings.read<string>('cinemetaUrl')) ?? DEFAULT_CINEMETA

  async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
    const response = await fetch(url, { signal, headers: { 'User-Agent': USER_AGENT } })
    if (!response.ok) return null
    return response.json()
  }

  async function resolveDirectMeta(
    cinemeta: string,
    id: string,
    signal?: AbortSignal
  ): Promise<MetaResult[]> {
    const [movieJson, seriesJson] = await Promise.all([
      fetchJson(buildMetaUrl(cinemeta, 'movie', id), signal).catch(() => null),
      fetchJson(buildMetaUrl(cinemeta, 'series', id), signal).catch(() => null),
    ])
    const movie = parseSingleMeta(movieJson, 'movie')
    const series = parseSingleMeta(seriesJson, 'series')
    if (movie) return [movie]
    if (series) return [series]
    return []
  }

  core.ipc.handle('searchMeta', async (payload: unknown): Promise<MetaResult[]> => {
    const { query } = payload as SearchMetaPayload
    if (!query || !query.trim()) return []

    searchController?.abort()
    searchController = new AbortController()
    const { signal } = searchController
    const cinemeta = await readCinemeta()
    const directId = parseDirectMetaId(query)

    if (directId) {
      const results = await resolveDirectMeta(cinemeta, directId, signal)
      core.logger.info(
        `Stremio direct meta lookup "${directId}" returned ${results.length} results`
      )
      return results
    }

    const [movieJson, seriesJson] = await Promise.all([
      fetchJson(buildSearchUrl(cinemeta, 'movie', query), signal).catch(() => null),
      fetchJson(buildSearchUrl(cinemeta, 'series', query), signal).catch(() => null),
    ])

    const results = mergeByRank(
      parseMetaSearch(movieJson, 'movie'),
      parseMetaSearch(seriesJson, 'series')
    )
    core.logger.info(`Stremio meta search "${query}" returned ${results.length} results`)
    return results
  })

  core.ipc.handle('getSeriesEpisodes', async (payload: unknown): Promise<EpisodeResult[]> => {
    const { id } = payload as GetSeriesEpisodesPayload
    if (!id) return []
    const cinemeta = await readCinemeta()
    const json = await fetchJson(buildSeriesMetaUrl(cinemeta, id))
    return parseSeriesEpisodes(json)
  })

  core.ipc.handle('getStreams', async (payload: unknown): Promise<StreamResult[]> => {
    const { type, id } = payload as GetStreamsPayload
    if (!id) return []
    const bases = await readAddonBases()
    const lists = await Promise.all(
      bases.map(async (base) => {
        const json = await fetchJson(buildStreamUrl(base, type, id))
        return parseStreams(json, addonLabelFromBase(base))
      })
    )
    const results = mergeStreams(lists)
    core.logger.info(
      `Stremio streams ${type}/${id} returned ${results.length} results from ${bases.length} addon(s)`
    )
    return results
  })

  core.ipc.handle('copyText', async (payload: unknown): Promise<void> => {
    const { text } = payload as CopyTextPayload
    await core.clipboard.writeText(text)
    core.logger.info('Copied stream link to clipboard')
  })

  core.ipc.handle('openExternal', async (payload: unknown): Promise<void> => {
    const { url } = payload as OpenExternalPayload
    await core.shell.open(url)
    core.logger.info('Opened stream link externally')
  })

  core.ipc.handle('getActionSettings', async (): Promise<ActionSettings> => {
    const saved = await core.settings.read<unknown>('enterActionPriority')
    return { enterActionPriority: normalizeEnterActionPriority(saved) }
  })

  core.ipc.handle('getFavorites', async (): Promise<MetaResult[]> => {
    return parseFavorites(await core.storage.read(FAVORITES_FILE))
  })

  core.ipc.handle('toggleFavorite', async (payload: unknown): Promise<ToggleFavoriteResult> => {
    const { meta } = payload as ToggleFavoritePayload
    const current = parseFavorites(await core.storage.read(FAVORITES_FILE))
    const { favorites, isFavorite } = toggleFavorite(current, meta)
    await core.storage.write(FAVORITES_FILE, favorites)
    core.logger.info(`${isFavorite ? 'Added' : 'Removed'} favorite ${meta.id}`)
    return { favorites, isFavorite }
  })

  core.ipc.handle('getRecents', async (): Promise<MetaResult[]> => {
    return parseRecents(await core.storage.read(RECENTS_FILE))
  })

  core.ipc.handle('addRecent', async (payload: unknown): Promise<AddRecentResult> => {
    const { meta } = payload as AddRecentPayload
    const recents = touchRecent(parseRecents(await core.storage.read(RECENTS_FILE)), meta)
    await core.storage.write(RECENTS_FILE, recents)
    core.logger.info(`Updated recents with ${meta.id}`)
    return { recents }
  })
}
