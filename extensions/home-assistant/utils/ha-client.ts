import type {
  HaConnectionState,
  HaCredentials,
  HaEntity,
  HaStatusResult,
  RawHaState,
} from '../types.ts'

export interface HaClient {
  probe(): Promise<void>
  listStates(): Promise<HaEntity[]>
  /** Renders a Jinja template (`POST /api/template`), read-only. */
  renderTemplate(template: string): Promise<string>
  /** Current state per id (`/api/states/<id>`); ids HA does not know are skipped. */
  getStates(entityIds: string[]): Promise<HaEntity[]>
  /** Returns the states HA reports as changed while the service ran. */
  callService(domain: string, service: string, data: Record<string, unknown>): Promise<HaEntity[]>
  /**
   * 24 h history (`GET /api/history/period/<start>`). Returns one array of raw
   * state rows per requested entity id (empty when recorder has nothing).
   */
  history(entityIds: string[], startIso: string): Promise<Record<string, unknown[]>>
}

function isRawState(v: unknown): v is RawHaState {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as RawHaState).entity_id === 'string' &&
    typeof (v as RawHaState).state === 'string'
  )
}

export function normalizeHost(host: string): string {
  return host.trim().replace(/\/+$/, '')
}

export function normalizeEntity(raw: RawHaState): HaEntity {
  const entityId = raw.entity_id
  const domain = entityId.includes('.') ? entityId.slice(0, entityId.indexOf('.')) : entityId
  const friendly = raw.attributes.friendly_name
  const name = typeof friendly === 'string' && friendly.trim() ? friendly : entityId
  const unitRaw = raw.attributes.unit_of_measurement
  const unit = typeof unitRaw === 'string' && unitRaw.trim() ? unitRaw : undefined
  let lastChangedMs: number | undefined
  if (typeof raw.last_changed === 'string' && raw.last_changed) {
    const ms = Date.parse(raw.last_changed)
    if (Number.isFinite(ms)) lastChangedMs = ms
  }
  return {
    entityId,
    domain,
    name,
    state: raw.state,
    unit,
    attributes: raw.attributes ?? {},
    ...(lastChangedMs != null ? { lastChangedMs } : {}),
  }
}

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const msg = err.message.toLowerCase()
  return (
    err.name === 'TypeError' ||
    msg.includes('fetch failed') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('network') ||
    msg.includes('socket')
  )
}

export function mapHaError(err: unknown, host?: string): HaStatusResult {
  if (!(err instanceof Error)) {
    return { state: 'error', message: 'Unknown Home Assistant error', host }
  }

  const message = err.message
  let state: HaConnectionState = 'error'

  if (
    message.includes('URL is not configured') ||
    message.includes('access token is not configured')
  ) {
    state = 'misconfigured'
  } else if (message.includes('401') || message.toLowerCase().includes('auth failed')) {
    state = 'auth_failed'
  } else if (isNetworkError(err)) {
    state = 'unreachable'
  }

  return { state, message, host }
}

/**
 * Probes Home Assistant reachability. Used by the `getStatus` IPC channel.
 */
export async function probeHaStatus(
  getCredentials: () => Promise<HaCredentials>,
  probe: () => Promise<unknown>
): Promise<HaStatusResult> {
  let host: string | undefined
  try {
    const creds = await getCredentials()
    host = normalizeHost(creds.host)
    if (!host) {
      return {
        state: 'misconfigured',
        message: 'Home Assistant URL is not configured',
      }
    }
    if (!creds.token.trim()) {
      return {
        state: 'misconfigured',
        message: 'Home Assistant access token is not configured',
        host,
      }
    }

    await probe()
    return { state: 'ready', host }
  } catch (err) {
    return mapHaError(err, host)
  }
}

export function createHaClient(getCredentials: () => Promise<HaCredentials>): HaClient {
  async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const creds = await getCredentials()
    const host = normalizeHost(creds.host)
    if (!host) throw new Error('Home Assistant URL is not configured')
    if (!creds.token.trim()) throw new Error('Home Assistant access token is not configured')

    const headers: Record<string, string> = {
      Authorization: `Bearer ${creds.token.trim()}`,
      ...(init.headers as Record<string, string> | undefined),
    }

    const res = await fetch(`${host}${path}`, { ...init, headers })

    if (res.status === 401) {
      throw new Error('Home Assistant auth failed: HTTP 401')
    }
    if (!res.ok) {
      throw new Error(`Home Assistant request failed: HTTP ${res.status}`)
    }
    return res
  }

  return {
    async probe() {
      await authedFetch('/api/')
    },

    async listStates() {
      const res = await authedFetch('/api/states')
      const raw = (await res.json()) as RawHaState[]
      return raw.map(normalizeEntity)
    },

    async renderTemplate(template) {
      const res = await authedFetch('/api/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template }),
      })
      return res.text()
    },

    async getStates(entityIds) {
      const results = await Promise.all(
        entityIds.map(async (id) => {
          try {
            const res = await authedFetch(`/api/states/${encodeURIComponent(id)}`)
            const raw = (await res.json()) as unknown
            return isRawState(raw) ? normalizeEntity(raw) : null
          } catch (err) {
            if (err instanceof Error && err.message.includes('HTTP 404')) return null
            throw err
          }
        })
      )
      return results.filter((e): e is HaEntity => e !== null)
    },

    async callService(domain, service, data) {
      const res = await authedFetch(`/api/services/${domain}/${service}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      let body: unknown = null
      try {
        body = await res.json()
      } catch {
        return []
      }
      return Array.isArray(body) ? body.filter(isRawState).map(normalizeEntity) : []
    },

    async history(entityIds, startIso) {
      const ids = [...new Set(entityIds.filter(Boolean))]
      if (!ids.length) return {}
      const qs = new URLSearchParams({
        filter_entity_id: ids.join(','),
        significant_changes_only: '0',
      })
      qs.append('minimal_response', '')
      const res = await authedFetch(
        `/api/history/period/${encodeURIComponent(startIso)}?${qs.toString()}`
      )
      const body = (await res.json()) as unknown
      const out: Record<string, unknown[]> = {}
      for (const id of ids) out[id] = []
      if (!Array.isArray(body)) return out
      body.forEach((series, index) => {
        if (!Array.isArray(series) || !series.length) return
        const first = series[0] as Record<string, unknown>
        const entityId =
          typeof first.entity_id === 'string' ? first.entity_id : (ids[index] ?? null)
        if (!entityId || !(entityId in out)) return
        out[entityId] = series as unknown[]
      })
      return out
    },
  }
}
