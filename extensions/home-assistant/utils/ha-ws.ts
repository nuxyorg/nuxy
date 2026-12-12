import type { HaCredentials, HaEntity, RawHaState } from '../types.ts'
import { normalizeEntity, normalizeHost } from './ha-client.ts'

export type HaWsConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'auth_failed'
  | 'reconnecting'
  | 'polling'

/** Subset of the DOM/Node WebSocket API the session needs. */
export interface WebSocketLike {
  readyState: number
  send(data: string): void
  close(): void
  onopen: ((ev?: unknown) => void) | null
  onmessage: ((ev: { data: string }) => void) | null
  onclose: ((ev?: unknown) => void) | null
  onerror: ((ev?: unknown) => void) | null
}

export type CreateSocket = (url: string) => WebSocketLike

/** Compressed entity from `subscribe_entities` (`s`/`a` keys). */
export interface CompressedEntity {
  s?: string
  a?: Record<string, unknown>
  c?: unknown
  lc?: number
  lu?: number
}

/** One `c` entry: `+` holds what changed, `-` the attribute keys that went away. */
export interface CompressedEntityChange {
  '+'?: CompressedEntity
  '-'?: { a?: string[] }
}

export interface EntityDiff {
  a?: Record<string, CompressedEntity>
  c?: Record<string, CompressedEntityChange>
  r?: string[]
}

export interface HaWebSocketOptions {
  getCredentials: () => Promise<HaCredentials>
  createSocket?: CreateSocket
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void
  random?: () => number
  onEntities?: (entities: HaEntity[], changedIds: string[]) => void
  onConnection?: (state: HaWsConnectionState, meta?: { retryInMs?: number }) => void
  idleMs?: number
  pingIntervalMs?: number
  maxMissedPongs?: number
}

export interface HaWebSocket {
  readonly connectionState: HaWsConnectionState
  retain(): void
  release(): void
  getEntities(): HaEntity[]
  forceResync(): Promise<void>
  callService(domain: string, service: string, data: Record<string, unknown>): Promise<HaEntity[]>
  renderTemplate(template: string): Promise<string>
  /** Entity id → area name (empty when HA has no area). Cached briefly. */
  listEntityAreas(): Promise<Map<string, string>>
  dispose(): void
}

const OPEN = 1

export function toWsUrl(host: string): string {
  const base = normalizeHost(host)
  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new Error('Home Assistant URL is not configured')
  }
  if (url.protocol === 'http:') url.protocol = 'ws:'
  else if (url.protocol === 'https:') url.protocol = 'wss:'
  else throw new Error('Home Assistant URL must be http or https')
  url.pathname = '/api/websocket'
  url.search = ''
  url.hash = ''
  return url.toString()
}

/** Exponential backoff: 1s → 2 → 4 → … capped at 30s, plus up to 25% jitter. */
export function nextBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt))
  return Math.round(base * (1 + random() * 0.25))
}

export function compressedToEntity(entityId: string, raw: CompressedEntity): HaEntity {
  const entity = normalizeEntity({
    entity_id: entityId,
    state: typeof raw.s === 'string' ? raw.s : 'unknown',
    attributes: raw.a && typeof raw.a === 'object' ? raw.a : {},
  })
  // HA compressed `lc` is unix seconds.
  if (typeof raw.lc === 'number' && Number.isFinite(raw.lc)) {
    entity.lastChangedMs = raw.lc * 1000
  }
  return entity
}

/** Applies one `subscribe_entities` change (a diff, not a full state) onto the cached entity. */
function applyEntityChange(
  entityId: string,
  prev: HaEntity | undefined,
  change: CompressedEntityChange
): HaEntity {
  const plus = change?.['+'] ?? {}
  const attributes: Record<string, unknown> = { ...(prev?.attributes ?? {}) }
  for (const key of change?.['-']?.a ?? []) delete attributes[key]
  if (plus.a && typeof plus.a === 'object') Object.assign(attributes, plus.a)
  const next = compressedToEntity(entityId, {
    s: typeof plus.s === 'string' ? plus.s : (prev?.state ?? 'unknown'),
    a: attributes,
  })
  if (typeof plus.lc === 'number' && Number.isFinite(plus.lc)) {
    next.lastChangedMs = plus.lc * 1000
  } else if (prev?.lastChangedMs != null) {
    next.lastChangedMs = prev.lastChangedMs
  }
  return next
}

/** Mutates `map`; returns entity ids that were added, changed, or removed. */
export function applyEntityDiff(map: Map<string, HaEntity>, diff: EntityDiff): string[] {
  const touched: string[] = []
  if (diff.a) {
    for (const [id, raw] of Object.entries(diff.a)) {
      map.set(id, compressedToEntity(id, raw))
      touched.push(id)
    }
  }
  if (diff.c) {
    for (const [id, change] of Object.entries(diff.c)) {
      map.set(id, applyEntityChange(id, map.get(id), change))
      touched.push(id)
    }
  }
  if (diff.r) {
    for (const id of diff.r) {
      if (map.delete(id)) touched.push(id)
    }
  }
  return touched
}

type PendingRpc = {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
}

export function createHaWebSocket(opts: HaWebSocketOptions): HaWebSocket {
  const createSocket =
    opts.createSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike)
  const schedule = opts.setTimeout ?? setTimeout
  const clear = opts.clearTimeout ?? clearTimeout
  const random = opts.random ?? Math.random
  const idleMs = opts.idleMs ?? 30_000
  const pingIntervalMs = opts.pingIntervalMs ?? 20_000
  const maxMissedPongs = opts.maxMissedPongs ?? 2

  const entities = new Map<string, HaEntity>()
  const pending = new Map<number, PendingRpc>()
  let socket: WebSocketLike | null = null
  let nextId = 1
  let retainCount = 0
  let disposed = false
  let connectionState: HaWsConnectionState = 'idle'
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let pingTimer: ReturnType<typeof setTimeout> | null = null
  let missedPongs = 0
  let eventSubId: number | null = null
  let useStateChanged = false
  let authed = false

  function setState(state: HaWsConnectionState, meta?: { retryInMs?: number }): void {
    if (connectionState === state && meta?.retryInMs == null) return
    connectionState = state
    opts.onConnection?.(state, meta)
  }

  function emitEntities(changedIds: string[]): void {
    opts.onEntities?.([...entities.values()], changedIds)
  }

  function clearReconnect(): void {
    if (reconnectTimer !== null) {
      clear(reconnectTimer)
      reconnectTimer = null
    }
  }

  function clearIdle(): void {
    if (idleTimer !== null) {
      clear(idleTimer)
      idleTimer = null
    }
  }

  function clearPing(): void {
    if (pingTimer !== null) {
      clear(pingTimer)
      pingTimer = null
    }
    missedPongs = 0
  }

  function rejectAll(err: Error): void {
    for (const p of pending.values()) p.reject(err)
    pending.clear()
  }

  function send(msg: Record<string, unknown>): number | null {
    if (!socket || socket.readyState !== OPEN || !authed) return null
    const id = nextId++
    socket.send(JSON.stringify({ ...msg, id }))
    return id
  }

  function request(msg: Record<string, unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = send(msg)
      if (id == null) {
        reject(new Error('Home Assistant WebSocket is not connected'))
        return
      }
      pending.set(id, { resolve, reject })
    })
  }

  function schedulePing(): void {
    clearPing()
    const tick = (): void => {
      if (!socket || socket.readyState !== OPEN || !authed) return
      if (missedPongs >= maxMissedPongs) {
        socket.close()
        return
      }
      const id = send({ type: 'ping' })
      if (id != null) {
        missedPongs++
        // Ping replies as `pong` with the same id (or type pong) — handled in onMessage.
        pending.set(id, {
          resolve: () => {
            missedPongs = Math.max(0, missedPongs - 1)
          },
          reject: () => {},
        })
      }
      pingTimer = schedule(tick, pingIntervalMs)
    }
    pingTimer = schedule(tick, pingIntervalMs)
  }

  async function bootstrap(): Promise<void> {
    const states = (await request({ type: 'get_states' })) as RawHaState[]
    entities.clear()
    if (Array.isArray(states)) {
      for (const raw of states) {
        const e = normalizeEntity(raw)
        entities.set(e.entityId, e)
      }
    }
    emitEntities([...entities.keys()])

    useStateChanged = false
    try {
      const subId = await new Promise<number>((resolve, reject) => {
        const id = send({ type: 'subscribe_entities' })
        if (id == null) {
          reject(new Error('not connected'))
          return
        }
        pending.set(id, {
          resolve: () => resolve(id),
          reject,
        })
      })
      eventSubId = subId
    } catch {
      useStateChanged = true
      const subId = await new Promise<number>((resolve, reject) => {
        const id = send({ type: 'subscribe_events', event_type: 'state_changed' })
        if (id == null) {
          reject(new Error('not connected'))
          return
        }
        pending.set(id, {
          resolve: () => resolve(id),
          reject,
        })
      })
      eventSubId = subId
    }
    schedulePing()
    setState('connected')
    reconnectAttempt = 0
  }

  function handleEvent(msg: { id?: number; event?: unknown }): void {
    if (eventSubId != null && msg.id !== eventSubId) return
    const event = msg.event
    if (!event || typeof event !== 'object') return

    if (useStateChanged) {
      const ev = event as {
        event_type?: string
        data?: { entity_id?: string; new_state?: RawHaState | null }
      }
      if (ev.event_type !== 'state_changed') return
      const id = ev.data?.entity_id
      const raw = ev.data?.new_state
      if (!id) return
      if (!raw) {
        entities.delete(id)
        emitEntities([id])
        return
      }
      const e = normalizeEntity(raw)
      entities.set(e.entityId, e)
      emitEntities([e.entityId])
      return
    }

    const touched = applyEntityDiff(entities, event as EntityDiff)
    if (touched.length) emitEntities(touched)
  }

  function onMessage(raw: string): void {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }
    const type = msg.type

    if (type === 'auth_required') {
      void opts.getCredentials().then((c) => {
        socket?.send(JSON.stringify({ type: 'auth', access_token: c.token.trim() }))
      })
      return
    }
    if (type === 'auth_ok') {
      authed = true
      void bootstrap().catch((err) => {
        opts.onConnection?.('idle')
        rejectAll(err instanceof Error ? err : new Error(String(err)))
      })
      return
    }
    if (type === 'auth_invalid') {
      authed = false
      setState('auth_failed')
      rejectAll(new Error('Home Assistant auth failed'))
      socket?.close()
      return
    }
    if (type === 'pong') {
      const id = msg.id
      if (typeof id === 'number') {
        const p = pending.get(id)
        pending.delete(id)
        p?.resolve(null)
      } else {
        missedPongs = Math.max(0, missedPongs - 1)
      }
      return
    }
    if (type === 'result') {
      const id = msg.id
      if (typeof id !== 'number') return
      const p = pending.get(id)
      pending.delete(id)
      if (!p) return
      if (msg.success) p.resolve(msg.result)
      else {
        const err = msg.error as { message?: string } | undefined
        p.reject(new Error(err?.message ?? 'Home Assistant command failed'))
      }
      return
    }
    if (type === 'event') {
      handleEvent(msg as { id?: number; event?: unknown })
    }
  }

  function attach(s: WebSocketLike): void {
    socket = s
    s.onmessage = (ev) => onMessage(String(ev.data))
    s.onerror = () => {
      /* close follows */
    }
    s.onclose = () => {
      clearPing()
      authed = false
      eventSubId = null
      socket = null
      rejectAll(new Error('Home Assistant WebSocket closed'))
      // Bad credentials: stay failed until the user fixes the token.
      if (connectionState === 'auth_failed') return
      if (disposed || retainCount <= 0) {
        setState('idle')
        return
      }
      clearReconnect()
      const delay = nextBackoffMs(reconnectAttempt, random)
      reconnectAttempt++
      setState('reconnecting', { retryInMs: delay })
      reconnectTimer = schedule(() => {
        reconnectTimer = null
        void openSocket()
      }, delay)
    }
  }

  async function openSocket(): Promise<void> {
    if (disposed || retainCount <= 0) return
    clearReconnect()
    if (socket && socket.readyState === OPEN) return
    setState(connectionState === 'reconnecting' ? 'reconnecting' : 'connecting')
    authed = false
    nextId = 1
    try {
      const { host, token } = await opts.getCredentials()
      if (disposed || retainCount <= 0) return
      if (!token.trim()) {
        setState('auth_failed')
        return
      }
      const url = toWsUrl(host)
      const s = createSocket(url)
      if (disposed || retainCount <= 0) {
        s.close()
        return
      }
      attach(s)
    } catch {
      if (disposed || retainCount <= 0) return
      const delay = nextBackoffMs(reconnectAttempt, random)
      reconnectAttempt++
      setState('reconnecting', { retryInMs: delay })
      reconnectTimer = schedule(() => {
        reconnectTimer = null
        void openSocket()
      }, delay)
    }
  }

  function retain(): void {
    if (disposed) return
    retainCount++
    clearIdle()
    if (!socket || socket.readyState !== OPEN) void openSocket()
  }

  function release(): void {
    if (disposed) return
    retainCount = Math.max(0, retainCount - 1)
    if (retainCount > 0) return
    clearIdle()
    idleTimer = schedule(() => {
      idleTimer = null
      if (retainCount > 0 || disposed) return
      clearReconnect()
      clearPing()
      socket?.close()
      socket = null
      setState('idle')
    }, idleMs)
  }

  return {
    get connectionState() {
      return connectionState
    },
    retain,
    release,
    getEntities: () => [...entities.values()],
    async forceResync() {
      if (!authed) {
        retain()
        return
      }
      await bootstrap()
    },
    async callService(domain, service, data) {
      const result = await request({
        type: 'call_service',
        domain,
        service,
        service_data: data,
        return_response: false,
      })
      if (!Array.isArray(result)) return []
      return result.map((raw) => normalizeEntity(raw as RawHaState))
    },
    async listEntityAreas() {
      const [entitiesRaw, areasRaw] = await Promise.all([
        request({ type: 'config/entity_registry/list' }),
        request({ type: 'config/area_registry/list' }),
      ])
      const areaNames = new Map<string, string>()
      if (Array.isArray(areasRaw)) {
        for (const row of areasRaw) {
          if (!row || typeof row !== 'object') continue
          const r = row as { area_id?: unknown; name?: unknown }
          if (typeof r.area_id === 'string' && typeof r.name === 'string') {
            areaNames.set(r.area_id, r.name)
          }
        }
      }
      const out = new Map<string, string>()
      if (Array.isArray(entitiesRaw)) {
        for (const row of entitiesRaw) {
          if (!row || typeof row !== 'object') continue
          const r = row as { entity_id?: unknown; area_id?: unknown }
          if (typeof r.entity_id !== 'string') continue
          if (typeof r.area_id === 'string' && areaNames.has(r.area_id)) {
            out.set(r.entity_id, areaNames.get(r.area_id)!)
          }
        }
      }
      return out
    },
    async renderTemplate(template) {
      // render_template is a subscription; take the first event then unsubscribe.
      const id = send({ type: 'render_template', template })
      if (id == null) throw new Error('Home Assistant WebSocket is not connected')
      return new Promise<string>((resolve, reject) => {
        pending.set(id, {
          resolve: () => {
            /* subscription ack */
          },
          reject,
        })
        const prev = socket!.onmessage
        const onEvt = (ev: { data: string }): void => {
          prev?.(ev)
          let msg: Record<string, unknown>
          try {
            msg = JSON.parse(String(ev.data)) as Record<string, unknown>
          } catch {
            return
          }
          if (msg.type === 'event' && msg.id === id) {
            const event = msg.event as { result?: string } | undefined
            socket!.onmessage = prev
            send({ type: 'unsubscribe_events', subscription: id })
            resolve(typeof event?.result === 'string' ? event.result : String(event?.result ?? ''))
          }
        }
        socket!.onmessage = onEvt
      })
    },
    dispose() {
      disposed = true
      retainCount = 0
      clearIdle()
      clearReconnect()
      clearPing()
      rejectAll(new Error('Home Assistant WebSocket disposed'))
      socket?.close()
      socket = null
      setState('idle')
    },
  }
}
