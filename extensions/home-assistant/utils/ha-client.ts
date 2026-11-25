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
  callService(domain: string, service: string, data: Record<string, unknown>): Promise<void>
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
  return {
    entityId,
    domain,
    name,
    state: raw.state,
    unit,
    attributes: raw.attributes ?? {},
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

    async callService(domain, service, data) {
      await authedFetch(`/api/services/${domain}/${service}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    },
  }
}
