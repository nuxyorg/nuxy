import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import { createHaClient, normalizeHost, probeHaStatus } from './utils/ha-client.ts'
import { filterEntities, parseDomainAllowlist, parseRefreshSeconds } from './utils/domains.ts'
import { attachClimateRelated } from './utils/related.ts'
import { EXT_ID, buildEvalItem, matchEntities } from './utils/omnibar.ts'
import type {
  CallServicePayload,
  EntityIdPayload,
  HaCredentials,
  HaEntity,
  HaEvalItem,
  HaStatusResult,
  ListEntitiesPayload,
  OpenToolPayload,
  OpenToolResult,
  SetClimatePayload,
} from './types.ts'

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

  let statesCache: { at: number; entities: Promise<HaEntity[]> } | null = null

  function cachedStates(): Promise<HaEntity[]> {
    if (statesCache && Date.now() - statesCache.at < STATES_CACHE_MS) return statesCache.entities
    const entities = client.listStates()
    statesCache = { at: Date.now(), entities }
    // A failed fetch must not stick in the cache.
    entities.catch(() => {
      if (statesCache?.entities === entities) statesCache = null
    })
    return entities
  }

  core.ipc.handle(
    'getStatus',
    async (): Promise<HaStatusResult> => {
      const result = await probeHaStatus(getCredentials, () => client.probe())
      if (result.state !== 'ready') return result
      try {
        const entities = await client.listStates()
        const domains = await getDomains()
        const count = filterEntities(entities, domains).length
        return { ...result, entityCount: count }
      } catch {
        return result
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('getRefreshSeconds', async (): Promise<number> => {
    return parseRefreshSeconds(await core.settings.read<string>('refreshSeconds'))
  })

  core.ipc.handle('list', async (payload?: unknown): Promise<HaEntity[]> => {
    const query =
      payload && typeof payload === 'object' && 'query' in payload
        ? String((payload as ListEntitiesPayload).query ?? '')
        : ''
    const all = await client.listStates()
    const domains = await getDomains()
    return attachClimateRelated(filterEntities(all, domains, query), all)
  })

  core.ipc.handle('callService', async (payload: unknown): Promise<void> => {
    const { entityId, domain, service, data } = payload as CallServicePayload
    if (typeof entityId !== 'string' || !entityId.includes('.')) {
      throw new Error('Invalid entity id')
    }
    if (typeof domain !== 'string' || typeof service !== 'string') {
      throw new Error('Invalid service call')
    }
    await client.callService(domain, service, { entity_id: entityId, ...(data ?? {}) })
    core.logger.info(`HA ${domain}.${service} → ${entityId}`)
  })

  async function entityService(
    entityId: string,
    domain: string,
    service: string,
    data: Record<string, unknown> = {}
  ): Promise<void> {
    await client.callService(domain, service, { entity_id: entityId, ...data })
  }

  async function toggleEntity(entityId: string): Promise<void> {
    const domain = entityId.split('.')[0] ?? ''
    if (domain === 'lock') {
      const entities = await client.listStates()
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

  // ── omnibar ────────────────────────────────────────────────────────────────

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
        const domains = await getDomains()
        const entities = filterEntities(await cachedStates(), domains)
        const t = (key: string, params?: Record<string, string | number>): string =>
          core.i18n.t(key, params)
        return {
          items: matchEntities(entities, text).map((m) => buildEvalItem(m.entity, m.confidence, t)),
        }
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
      if (typeof entityId !== 'string' || !/^[a-z_]+\.[\w]+$/.test(entityId)) {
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
}
