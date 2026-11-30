import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import { createHaClient, normalizeHost, probeHaStatus } from './utils/ha-client.ts'
import { filterEntities, parseDomainAllowlist } from './utils/domains.ts'
import { attachRelatedMetrics } from './utils/related.ts'
import { attachClimateExtras, groupClimateDevices } from './utils/grouping.ts'
import { EXTRAS_INTEGRATION } from './utils/ac-extras.ts'
import { EXT_ID, parseCommand } from './utils/omnibar.ts'
import {
  isHaRecentQuery,
  pushRecentCommand,
  recentCommandsToEvalItems,
  type RecentCommand,
} from './utils/recent-commands.ts'
import { normalizeLayout } from './utils/layout.ts'
import {
  appendLivePoint,
  downsampleHistory,
  historyBucketMs,
  historyRangeMs,
  isHistoryCacheFresh,
  parseHistoryResponse,
  qualifiesForHistory,
  type HistoryPoint,
  type HistoryRange,
  type HistorySeries,
} from './utils/history.ts'
import { createHaWebSocket } from './utils/ha-ws.ts'
import { createThrottle } from './utils/throttle.ts'
import {
  acknowledgeKey,
  parseWarnSettings,
  problemsForEntity,
  tempUnitOf,
  visibleProblems,
  type Problem,
} from './utils/problems.ts'
import type {
  CallServicePayload,
  EntityIdPayload,
  HaCredentials,
  HaEntity,
  HaEvalItem,
  HaLayout,
  HaProblem,
  HaStatusResult,
  ListEntitiesPayload,
  OpenToolPayload,
  OpenToolResult,
  SetClimatePayload,
  StatesPayload,
} from './types.ts'

const LAYOUT_FILE = 'layout.json'
const ACK_FILE = 'problems-ack.json'
const RECENT_FILE = 'recent-commands.json'
const ENTITY_ID_RE = /^[a-z_]+\.[\w]+$/
/** Animation-friendly coalesce for chatty power sensors. */
const PUSH_THROTTLE_MS = 100
/** REST poll while the WebSocket upgrade is unavailable (proxy, etc.). */
const REST_FALLBACK_MS = 10_000

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'home-assistant' })
  core.registry.registerProvider({ name: 'home-assistant' })

  /** How long omnibar lookups reuse one `/api/states` fetch (keystrokes come in bursts). */
  const STATES_CACHE_MS = 10_000

  async function getCredentials(): Promise<HaCredentials> {
    const host = (await core.settings.read<string>('host')) ?? 'http://homeassistant.local:8123'
    if (!host.trim()) throw new Error('Home Assistant URL is not configured')
    const token = (await core.settings.read<string>('token')) ?? ''
    return { host, token }
  }

  async function getDomains(): Promise<Set<string>> {
    return parseDomainAllowlist(await core.settings.read<string>('domains'))
  }

  const client = createHaClient(getCredentials)

  /** Entity ids of the SmartThings Extras HA integration (empty when not installed). */
  const EXTRAS_CACHE_MS = 60_000
  let extrasCache: { at: number; ids: Set<string> } | null = null

  async function extrasEntityIds(): Promise<Set<string>> {
    if (extrasCache && Date.now() - extrasCache.at < EXTRAS_CACHE_MS) return extrasCache.ids
    let ids = new Set<string>()
    try {
      const raw = await renderTemplate(
        `{{ integration_entities('${EXTRAS_INTEGRATION}') | tojson }}`
      )
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) ids = new Set(parsed.filter((v) => typeof v === 'string'))
    } catch (err) {
      core.logger.silly('home-assistant: extras lookup failed', err)
    }
    extrasCache = { at: Date.now(), ids }
    return ids
  }

  let statesCache: { at: number; entities: Promise<HaEntity[]> } | null = null
  let restPollTimer: ReturnType<typeof setInterval> | null = null
  let restFallback = false

  function cachedStates(): Promise<HaEntity[]> {
    if (statesCache && Date.now() - statesCache.at < STATES_CACHE_MS) return statesCache.entities
    const entities = client.listStates()
    statesCache = { at: Date.now(), entities }
    entities.catch(() => {
      if (statesCache?.entities === entities) statesCache = null
    })
    return entities
  }

  async function loadAcked(): Promise<Set<string>> {
    const raw = await core.storage.read<unknown>(ACK_FILE).catch(() => null)
    if (!Array.isArray(raw)) return new Set()
    return new Set(raw.filter((v): v is string => typeof v === 'string'))
  }

  async function saveAcked(acked: Set<string>): Promise<void> {
    await core.storage.write(ACK_FILE, [...acked])
  }

  async function warnSettings() {
    const cache = new Map<string, unknown>()
    const read = (key: string): unknown => {
      if (cache.has(key)) return cache.get(key)
      return undefined
    }
    const keys = [
      'warn.batteryLow',
      'warn.batteryCritical',
      'warn.doorOpenMinutes',
      'warn.plugOffWatts',
      'warn.tempMin',
      'warn.tempMax',
      'warn.tempJump',
      'warn.unavailableSeconds',
      'warn.enable.filter',
      'warn.enable.unavailable',
      'warn.enable.battery',
      'warn.enable.abnormalTemp',
      'warn.enable.doorOpen',
      'warn.enable.plugOffWatts',
    ]
    await Promise.all(
      keys.map(async (key) => {
        cache.set(key, await core.settings.read(key))
      })
    )
    return parseWarnSettings((key) => cache.get(key))
  }

  function toHaProblem(p: Problem): HaProblem {
    return {
      id: p.id,
      severity: p.severity,
      titleKey: p.titleKey,
      detailKey: p.detailKey,
      detailVars: p.detailVars,
      entityId: p.entityId,
      value: p.value,
      action: p.action,
    }
  }

  const historyCache = new Map<string, HistorySeries>()

  async function attachProblems(entities: HaEntity[]): Promise<HaEntity[]> {
    const [settings, acked] = await Promise.all([warnSettings(), loadAcked()])
    const now = Date.now()
    return entities.map((e) => {
      const hist = historyCache.get(`r:24h:${e.entityId}`)?.points
      const history =
        hist
          ?.filter((p): p is { t: number; v: number } => p.v != null && Number.isFinite(p.v))
          .map((p) => ({ t: p.t, v: p.v })) ?? undefined
      const all = problemsForEntity(e, {
        now,
        settings,
        tempUnit: tempUnitOf(e),
        history,
      })
      const visible = visibleProblems(all, acked).map(toHaProblem)
      return visible.length ? { ...e, problems: visible } : { ...e, problems: undefined }
    })
  }

  function publishAttention(entities: HaEntity[]): void {
    const active = entities.some((e) => (e.problems?.length ?? 0) > 0)
    core.ipc.broadcast('attention', { active })
  }

  let areaCache: { at: number; map: Map<string, string> } | null = null
  const AREA_CACHE_MS = 5 * 60_000

  async function entityAreas(): Promise<Map<string, string>> {
    if (areaCache && Date.now() - areaCache.at < AREA_CACHE_MS) return areaCache.map
    if (ws.connectionState !== 'connected') return areaCache?.map ?? new Map()
    try {
      const map = await ws.listEntityAreas()
      areaCache = { at: Date.now(), map }
      return map
    } catch (err) {
      core.logger.silly('home-assistant: area registry failed', err)
      return areaCache?.map ?? new Map()
    }
  }

  async function prepareDashboard(all: HaEntity[], query = ''): Promise<HaEntity[]> {
    const domains = await getDomains()
    const extrasIds = await extrasEntityIds()
    const areas = await entityAreas()
    const withAreas = all.map((e) => {
      const area = areas.get(e.entityId)
      return area ? { ...e, area } : e
    })
    const coreEntities = extrasIds.size
      ? withAreas.filter((e) => !extrasIds.has(e.entityId))
      : withAreas
    const prepared = attachClimateExtras(
      groupClimateDevices(
        attachRelatedMetrics(filterEntities(coreEntities, domains, query), coreEntities)
      ),
      withAreas,
      extrasIds
    )
    const withProblems = await attachProblems(prepared)
    publishAttention(withProblems)
    return withProblems
  }

  const push = createThrottle(PUSH_THROTTLE_MS, (entities: HaEntity[]) => {
    core.ipc.broadcast('entities', { entities })
  })

  function appendLiveHistory(all: HaEntity[]): void {
    const now = Date.now()
    for (const e of all) {
      if (!qualifiesForHistory(e)) continue
      const key = `r:24h:${e.entityId}`
      const cached = historyCache.get(key)
      if (!cached) continue
      const n = Number(e.state)
      const v = Number.isFinite(n) && e.state !== 'unavailable' && e.state !== 'unknown' ? n : null
      historyCache.set(key, appendLivePoint(cached, v, now))
    }
  }

  async function pushPrepared(all: HaEntity[]): Promise<void> {
    try {
      appendLiveHistory(all)
      push.push(await prepareDashboard(all))
    } catch (err) {
      core.logger.silly('home-assistant: push prepare failed', err)
    }
  }

  function stopRestFallback(): void {
    restFallback = false
    if (restPollTimer !== null) {
      clearInterval(restPollTimer)
      restPollTimer = null
    }
  }

  function startRestFallback(): void {
    if (restFallback) return
    restFallback = true
    core.logger.warn('home-assistant: WebSocket unavailable — falling back to REST polling')
    core.ipc.broadcast('connection', { state: 'polling', retryInMs: null })
    const tick = (): void => {
      void client
        .listStates()
        .then((all) => {
          statesCache = { at: Date.now(), entities: Promise.resolve(all) }
          return pushPrepared(all)
        })
        .catch((err) => core.logger.silly('home-assistant: REST poll failed', err))
    }
    tick()
    restPollTimer = setInterval(tick, REST_FALLBACK_MS)
  }

  const ws = createHaWebSocket({
    getCredentials,
    onEntities: (all) => {
      stopRestFallback()
      statesCache = { at: Date.now(), entities: Promise.resolve(all) }
      void pushPrepared(all)
    },
    onConnection: (state, meta) => {
      if (state === 'connected' || state === 'auth_failed') stopRestFallback()
      // First reconnect cycle after a failed upgrade → REST until WS recovers.
      if (state === 'reconnecting' && !restFallback) startRestFallback()
      core.ipc.broadcast('connection', {
        state: restFallback && state !== 'connected' ? 'polling' : state,
        retryInMs: meta?.retryInMs ?? null,
      })
    },
  })

  /** Prefer the live WS map; otherwise REST (cached for omnibar bursts). */
  async function rawStates(): Promise<HaEntity[]> {
    if (ws.connectionState === 'connected') {
      const live = ws.getEntities()
      if (live.length > 0) return live
    }
    return cachedStates()
  }

  async function renderTemplate(template: string): Promise<string> {
    if (ws.connectionState === 'connected') {
      try {
        return await ws.renderTemplate(template)
      } catch {
        /* fall through to REST */
      }
    }
    return client.renderTemplate(template)
  }

  async function callHaService(
    domain: string,
    service: string,
    data: Record<string, unknown>
  ): Promise<HaEntity[]> {
    if (ws.connectionState === 'connected') {
      try {
        return await ws.callService(domain, service, data)
      } catch (err) {
        core.logger.silly('home-assistant: WS call_service failed, trying REST', err)
      }
    }
    return client.callService(domain, service, data)
  }

  /** Opens (or keeps) the socket; paired release starts the idle close timer. */
  function touchSocket(): void {
    ws.retain()
    ws.release()
  }

  core.ipc.handle(
    'getStatus',
    async (): Promise<HaStatusResult> => {
      const result = await probeHaStatus(getCredentials, () => client.probe())
      if (result.state !== 'ready') return result
      try {
        const entities = await rawStates()
        const domains = await getDomains()
        const count = groupClimateDevices(
          attachRelatedMetrics(filterEntities(entities, domains), entities)
        ).length
        return { ...result, entityCount: count }
      } catch {
        return result
      }
    },
    { expose: 'public' }
  )

  /** @deprecated Spec 01 removes refreshSeconds; kept returning 0 for old frontends. */
  core.ipc.handle('getRefreshSeconds', async (): Promise<number> => 0)

  core.ipc.handle('watch', async (): Promise<void> => {
    ws.retain()
  })

  core.ipc.handle('unwatch', async (): Promise<void> => {
    ws.release()
  })

  core.ipc.handle('resync', async (): Promise<HaEntity[]> => {
    touchSocket()
    if (ws.connectionState === 'connected') {
      await ws.forceResync()
      return prepareDashboard(ws.getEntities())
    }
    statesCache = null
    return prepareDashboard(await client.listStates())
  })

  core.ipc.handle('list', async (payload?: unknown): Promise<HaEntity[]> => {
    const query =
      payload && typeof payload === 'object' && 'query' in payload
        ? String((payload as ListEntitiesPayload).query ?? '')
        : ''
    // Socket is retained by `watch` (tool open) or `eval` (omnibar); list stays request/response.
    const all = await rawStates()
    return prepareDashboard(all, query)
  })

  core.ipc.handle('states', async (payload: unknown): Promise<HaEntity[]> => {
    const ids = (payload as Partial<StatesPayload> | null)?.entityIds
    if (!Array.isArray(ids)) throw new Error('Invalid entity id list')
    for (const id of ids) {
      if (typeof id !== 'string' || !ENTITY_ID_RE.test(id)) throw new Error('Invalid entity id')
    }
    if (ws.connectionState === 'connected') {
      const live = ws.getEntities()
      const want = new Set(ids as string[])
      const found = live.filter((e) => want.has(e.entityId))
      if (found.length === want.size) return found
    }
    return client.getStates(ids as string[])
  })

  core.ipc.handle('callService', async (payload: unknown): Promise<HaEntity[]> => {
    const { entityId, domain, service, data } = payload as CallServicePayload
    if (typeof entityId !== 'string' || !entityId.includes('.')) {
      throw new Error('Invalid entity id')
    }
    if (typeof domain !== 'string' || typeof service !== 'string') {
      throw new Error('Invalid service call')
    }
    const changed = await callHaService(domain, service, {
      entity_id: entityId,
      ...(data ?? {}),
    })
    core.logger.info(`HA ${domain}.${service} → ${entityId}`)
    return changed
  })

  async function entityService(
    entityId: string,
    domain: string,
    service: string,
    data: Record<string, unknown> = {}
  ): Promise<void> {
    await callHaService(domain, service, { entity_id: entityId, ...data })
  }

  async function toggleEntity(entityId: string): Promise<void> {
    const domain = entityId.split('.')[0] ?? ''
    if (domain === 'lock') {
      const entities = await rawStates()
      const entity = entities.find((e) => e.entityId === entityId)
      const service = entity?.state === 'locked' ? 'unlock' : 'lock'
      await entityService(entityId, 'lock', service)
      return
    }
    if (['light', 'switch', 'fan', 'input_boolean'].includes(domain)) {
      await entityService(entityId, domain, 'toggle')
      return
    }
    await entityService(entityId, 'homeassistant', 'toggle')
  }

  core.ipc.handle('toggle', async (payload: unknown): Promise<void> => {
    const { entityId } = payload as EntityIdPayload
    await toggleEntity(entityId)
  })

  core.ipc.handle('turnOn', async (payload: unknown): Promise<void> => {
    const { entityId } = payload as EntityIdPayload
    const domain = entityId.split('.')[0] ?? ''
    if (domain === 'lock') {
      await entityService(entityId, 'lock', 'unlock')
      return
    }
    if (['light', 'switch', 'fan', 'input_boolean'].includes(domain)) {
      await entityService(entityId, domain, 'turn_on')
      return
    }
    await entityService(entityId, 'homeassistant', 'turn_on')
  })

  core.ipc.handle('turnOff', async (payload: unknown): Promise<void> => {
    const { entityId } = payload as EntityIdPayload
    const domain = entityId.split('.')[0] ?? ''
    if (domain === 'lock') {
      await entityService(entityId, 'lock', 'lock')
      return
    }
    if (['light', 'switch', 'fan', 'input_boolean'].includes(domain)) {
      await entityService(entityId, domain, 'turn_off')
      return
    }
    await entityService(entityId, 'homeassistant', 'turn_off')
  })

  core.ipc.handle('setClimate', async (payload: unknown): Promise<void> => {
    const { entityId, temperature, hvacMode } = payload as SetClimatePayload
    const data: Record<string, unknown> = {}
    if (typeof temperature === 'number') data.temperature = temperature
    if (typeof hvacMode === 'string' && hvacMode) data.hvac_mode = hvacMode
    if (Object.keys(data).length === 0)
      throw new Error('setClimate requires temperature or hvacMode')
    if (typeof temperature === 'number') {
      await entityService(entityId, 'climate', 'set_temperature', data)
    } else {
      await entityService(entityId, 'climate', 'set_hvac_mode', data)
    }
  })

  /** Opens the configured Home Assistant web UI in the system browser (Ctrl+K). */
  core.ipc.handle('openUi', async (): Promise<void> => {
    const { host } = await getCredentials()
    const url = normalizeHost(host)
    if (!url) throw new Error('Home Assistant URL is not configured')
    await core.shell.open(url)
  })

  core.ipc.handle('acknowledgeProblem', async (payload: unknown): Promise<HaEntity[]> => {
    const p = payload as {
      entityId?: unknown
      problemId?: unknown
      value?: unknown
    } | null
    if (
      typeof p?.entityId !== 'string' ||
      typeof p.problemId !== 'string' ||
      typeof p.value !== 'string'
    ) {
      throw new Error('Invalid acknowledgeProblem payload')
    }
    const key = acknowledgeKey({
      id: p.problemId as Problem['id'],
      severity: 'warning',
      titleKey: '',
      detailKey: '',
      entityId: p.entityId,
      value: p.value,
    })
    const acked = await loadAcked()
    acked.add(key)
    await saveAcked(acked)
    statesCache = null
    const all = await rawStates()
    const entities = await prepareDashboard(all)
    publishAttention(entities)
    return entities
  })

  core.ipc.handle('getLayout', async (): Promise<HaLayout> => {
    const raw = await core.storage.read<unknown>(LAYOUT_FILE).catch(() => null)
    return normalizeLayout(raw)
  })

  core.ipc.handle('setLayout', async (payload: unknown): Promise<HaLayout> => {
    const layout = normalizeLayout(payload)
    await core.storage.write(LAYOUT_FILE, layout)
    return layout
  })

  async function fetchHistoryWindow(
    ids: string[],
    startMs: number,
    endMs: number,
    range: HistoryRange,
    cachePrefix: string
  ): Promise<Record<string, HistoryPoint[]>> {
    const bucket = historyBucketMs(range)
    const out: Record<string, HistoryPoint[]> = {}
    const needFetch = ids.filter((id) => {
      const cached = historyCache.get(`${cachePrefix}:${id}`)
      return !cached || !isHistoryCacheFresh(cached.fetchedAt, endMs)
    })
    if (needFetch.length) {
      const startIso = new Date(startMs).toISOString()
      try {
        const raw = await client.history(needFetch, startIso)
        for (const id of needFetch) {
          const points = downsampleHistory(
            parseHistoryResponse(raw[id] ?? [], id),
            startMs,
            endMs,
            bucket
          )
          historyCache.set(`${cachePrefix}:${id}`, { entityId: id, fetchedAt: endMs, points })
        }
      } catch (err) {
        core.logger.silly('home-assistant: history fetch failed', err)
        for (const id of needFetch) {
          const key = `${cachePrefix}:${id}`
          if (!historyCache.has(key)) {
            historyCache.set(key, { entityId: id, fetchedAt: endMs, points: [] })
          }
        }
      }
    }
    for (const id of ids) out[id] = historyCache.get(`${cachePrefix}:${id}`)?.points ?? []
    return out
  }

  core.ipc.handle(
    'getHistory',
    async (
      payload: unknown
    ): Promise<{
      series: Record<string, HistoryPoint[]>
      compare?: Record<string, HistoryPoint[]>
    }> => {
      const p = (payload ?? {}) as {
        entityIds?: unknown
        range?: unknown
        compare?: unknown
      }
      if (!Array.isArray(p.entityIds)) throw new Error('Invalid entity id list')
      const ids = p.entityIds.filter(
        (id): id is string => typeof id === 'string' && ENTITY_ID_RE.test(id)
      )
      const range: HistoryRange =
        p.range === '7d' || p.range === '30d' || p.range === '24h' ? p.range : '24h'
      const now = Date.now()
      const windowMs = historyRangeMs(range)
      const startMs = now - windowMs
      const series = await fetchHistoryWindow(ids, startMs, now, range, `r:${range}`)
      if (!p.compare) return { series }
      const compare = await fetchHistoryWindow(
        ids,
        startMs - windowMs,
        startMs,
        range,
        `c:${range}`
      )
      return { series, compare }
    }
  )

  // ── omnibar ────────────────────────────────────────────────────────────────

  async function loadRecent(): Promise<RecentCommand[]> {
    const raw = await core.storage.read<unknown>(RECENT_FILE).catch(() => null)
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (x): x is RecentCommand =>
        !!x &&
        typeof x === 'object' &&
        typeof (x as RecentCommand).entityId === 'string' &&
        typeof (x as RecentCommand).domain === 'string' &&
        typeof (x as RecentCommand).service === 'string' &&
        typeof (x as RecentCommand).title === 'string'
    )
  }

  async function rememberCommand(cmd: RecentCommand): Promise<void> {
    const next = pushRecentCommand(await loadRecent(), cmd)
    await core.storage.write(RECENT_FILE, next)
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: HaEvalItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      if (p.glance) return { items: [] }
      const text = p.text ?? ''
      if (text.trim().length < 2) return { items: [] }
      try {
        const { token } = await getCredentials()
        if (!token.trim()) return { items: [] }
        const t = (key: string, params?: Record<string, string | number>): string =>
          core.i18n.t(key, params)
        if (isHaRecentQuery(text)) {
          return { items: recentCommandsToEvalItems(await loadRecent(), t) }
        }
        touchSocket()
        const domains = await getDomains()
        const entities = filterEntities(await rawStates(), domains)
        return { items: parseCommand(text, entities, t) }
      } catch (err) {
        core.logger.silly('home-assistant: omnibar lookup failed', err)
        return { items: [] }
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'ha:toggle',
    async (payload: unknown): Promise<void> => {
      const entityId = (payload as Partial<EntityIdPayload> | null)?.entityId
      if (typeof entityId !== 'string' || !ENTITY_ID_RE.test(entityId)) {
        throw new Error('Invalid entity id')
      }
      statesCache = null
      await toggleEntity(entityId)
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'ha:open',
    async (payload: unknown): Promise<OpenToolResult> => {
      const query = (payload as Partial<OpenToolPayload> | null)?.query
      return { toolId: EXT_ID, query: typeof query === 'string' ? query : '' }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'ha:command',
    async (payload: unknown): Promise<void> => {
      const p = payload as {
        entityId?: string
        domain?: string
        service?: string
        data?: Record<string, unknown>
        title?: string
      } | null
      if (!p || typeof p.entityId !== 'string' || !ENTITY_ID_RE.test(p.entityId)) {
        throw new Error('Invalid entity id')
      }
      if (typeof p.domain !== 'string' || typeof p.service !== 'string') {
        throw new Error('Invalid service call')
      }
      statesCache = null
      await callHaService(p.domain, p.service, {
        entity_id: p.entityId,
        ...(p.data ?? {}),
      })
      const name = p.entityId.includes('.')
        ? p.entityId.slice(p.entityId.indexOf('.') + 1)
        : p.entityId
      void rememberCommand({
        title:
          typeof p.title === 'string' && p.title ? p.title : `${p.domain}.${p.service} · ${name}`,
        entityId: p.entityId,
        domain: p.domain,
        service: p.service,
        ...(p.data ? { data: p.data } : {}),
        toolQuery: name,
      })
    },
    { expose: 'public' }
  )

  function mediaSnapshot(e: HaEntity): Record<string, unknown> {
    return {
      entityId: e.entityId,
      name: e.name,
      state: e.state,
      title: e.attributes.media_title ?? null,
      artist: e.attributes.media_artist ?? null,
      album: e.attributes.media_album_name ?? null,
      duration: e.attributes.media_duration ?? null,
      position: e.attributes.media_position ?? null,
      positionUpdatedAt: e.attributes.media_position_updated_at ?? null,
      volume: e.attributes.volume_level ?? null,
      appName: e.attributes.app_name ?? null,
    }
  }

  core.ipc.handle(
    'media.list',
    async (): Promise<{ players: Record<string, unknown>[] }> => {
      const all = await rawStates()
      const players = all.filter((e) => e.domain === 'media_player').map(mediaSnapshot)
      return { players }
    },
    { expose: 'public' }
  )

  const MEDIA_ACTIONS: Record<string, string> = {
    play_pause: 'media_play_pause',
    play: 'media_play',
    pause: 'media_pause',
    next: 'media_next_track',
    previous: 'media_previous_track',
    volume_set: 'volume_set',
  }

  core.ipc.handle(
    'media.control',
    async (payload: unknown): Promise<void> => {
      const p = payload as { entityId?: string; action?: string; volume?: number } | null
      if (!p || typeof p.entityId !== 'string' || !ENTITY_ID_RE.test(p.entityId)) {
        throw new Error('Invalid entity id')
      }
      if (!p.entityId.startsWith('media_player.')) throw new Error('Not a media_player entity')
      const service = typeof p.action === 'string' ? MEDIA_ACTIONS[p.action] : undefined
      if (!service) throw new Error('Invalid media action')
      const data: Record<string, unknown> = { entity_id: p.entityId }
      if (service === 'volume_set') {
        if (typeof p.volume !== 'number' || !Number.isFinite(p.volume)) {
          throw new Error('Invalid volume')
        }
        data.volume_level = Math.min(1, Math.max(0, p.volume))
      }
      statesCache = null
      await callHaService('media_player', service, data)
      try {
        const [fresh] = await client.getStates([p.entityId])
        if (fresh) core.ipc.broadcast('media.state', mediaSnapshot(fresh))
      } catch {
        /* ignore */
      }
    },
    { expose: 'public' }
  )
}
