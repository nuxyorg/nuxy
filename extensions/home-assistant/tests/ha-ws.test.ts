import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  applyEntityDiff,
  compressedToEntity,
  createHaWebSocket,
  nextBackoffMs,
  toWsUrl,
  type HaWebSocket,
  type WebSocketLike,
} from '../utils/ha-ws.ts'
import type { HaEntity } from '../types.ts'

/** Minimal WebSocket stand-in the client drives through callbacks. */
class MockSocket implements WebSocketLike {
  static openNext = true
  readyState = 0
  sent: unknown[] = []
  onopen: ((ev?: unknown) => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev?: unknown) => void) | null = null
  onerror: ((ev?: unknown) => void) | null = null
  readonly url: string

  constructor(url: string) {
    this.url = url
    queueMicrotask(() => {
      if (!MockSocket.openNext) {
        this.onerror?.(new Error('connect failed'))
        this.readyState = 3
        this.onclose?.()
        return
      }
      this.readyState = 1
      this.onopen?.()
    })
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }

  close(): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.()
  }

  emit(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
}

const creds = { host: 'http://ha.local:8123', token: 'tok' }

function lastSent(socket: MockSocket): unknown {
  return socket.sent[socket.sent.length - 1]
}

describe('toWsUrl', () => {
  it('maps http → ws and https → wss under /api/websocket', () => {
    expect(toWsUrl('http://ha.local:8123')).toBe('ws://ha.local:8123/api/websocket')
    expect(toWsUrl('https://ha.example/')).toBe('wss://ha.example/api/websocket')
  })

  it('rejects non-http(s) hosts', () => {
    expect(() => toWsUrl('ftp://ha.local')).toThrow(/http/i)
  })
})

describe('nextBackoffMs', () => {
  it('doubles from 1s and caps at 30s before jitter', () => {
    const noJitter = () => 0
    expect(nextBackoffMs(0, noJitter)).toBe(1000)
    expect(nextBackoffMs(1, noJitter)).toBe(2000)
    expect(nextBackoffMs(2, noJitter)).toBe(4000)
    expect(nextBackoffMs(10, noJitter)).toBe(30_000)
  })

  it('applies jitter without exceeding the cap by much', () => {
    const ms = nextBackoffMs(10, () => 1)
    expect(ms).toBeGreaterThanOrEqual(30_000)
    expect(ms).toBeLessThanOrEqual(30_000 * 1.25)
  })
})

describe('compressedToEntity / applyEntityDiff', () => {
  it('expands compressed keys into HaEntity', () => {
    expect(
      compressedToEntity('light.kitchen', {
        s: 'on',
        a: { friendly_name: 'Kitchen', brightness: 200 },
      })
    ).toEqual({
      entityId: 'light.kitchen',
      domain: 'light',
      name: 'Kitchen',
      state: 'on',
      attributes: { friendly_name: 'Kitchen', brightness: 200 },
      unit: undefined,
    })
  })

  it('applies add / change / remove diffs and returns touched ids', () => {
    const map = new Map<string, HaEntity>()
    const added = applyEntityDiff(map, {
      a: {
        'light.a': { s: 'off', a: { friendly_name: 'A' } },
        'switch.b': { s: 'on', a: {} },
      },
    })
    expect(added.sort()).toEqual(['light.a', 'switch.b'])
    expect(map.get('light.a')?.state).toBe('off')

    const changed = applyEntityDiff(map, {
      c: { 'light.a': { '+': { s: 'on' } } },
    })
    expect(changed).toEqual(['light.a'])
    expect(map.get('light.a')?.state).toBe('on')
    // `c` is a diff: attributes it does not mention are kept.
    expect(map.get('light.a')?.attributes).toEqual({ friendly_name: 'A' })
    expect(map.get('light.a')?.name).toBe('A')

    applyEntityDiff(map, {
      c: {
        'light.a': {
          '+': { a: { brightness: 120 }, lc: 1_700_000_000 },
          '-': { a: ['friendly_name'] },
        },
      },
    })
    expect(map.get('light.a')).toMatchObject({
      state: 'on',
      attributes: { brightness: 120 },
      name: 'light.a',
      lastChangedMs: 1_700_000_000_000,
    })

    const removed = applyEntityDiff(map, { r: ['switch.b'] })
    expect(removed).toEqual(['switch.b'])
    expect(map.has('switch.b')).toBe(false)
  })
})

describe('createHaWebSocket', () => {
  let sockets: MockSocket[]
  let session: HaWebSocket
  let entitiesEvents: HaEntity[][]
  let clocks: { now: number; timers: Map<number, { due: number; fn: () => void; id: number }> }
  let nextTimerId: number

  function flushMicrotasks(): Promise<void> {
    return new Promise((r) => queueMicrotask(r))
  }

  function advance(ms: number): void {
    clocks.now += ms
    const due = [...clocks.timers.values()].filter((t) => t.due <= clocks.now)
    for (const t of due) {
      clocks.timers.delete(t.id)
      t.fn()
    }
  }

  beforeEach(() => {
    MockSocket.openNext = true
    sockets = []
    entitiesEvents = []
    nextTimerId = 1
    clocks = { now: 1_000_000, timers: new Map() }
    session = createHaWebSocket({
      getCredentials: async () => creds,
      createSocket: (url) => {
        const s = new MockSocket(url)
        sockets.push(s)
        return s
      },
      setTimeout: (fn, ms) => {
        const id = nextTimerId++
        clocks.timers.set(id, { id, due: clocks.now + ms, fn: () => void fn() })
        return id as unknown as ReturnType<typeof setTimeout>
      },
      clearTimeout: (id) => {
        clocks.timers.delete(id as unknown as number)
      },
      random: () => 0,
      onEntities: (entities) => {
        entitiesEvents.push(entities)
      },
    })
  })

  afterEach(() => {
    session.dispose()
  })

  async function connectAuthed(socketIndex = 0): Promise<MockSocket> {
    session.retain()
    await flushMicrotasks()
    await flushMicrotasks()
    const socket = sockets[socketIndex]!
    expect(socket).toBeTruthy()
    socket.emit({ type: 'auth_required' })
    await flushMicrotasks()
    expect(lastSent(socket)).toEqual({ type: 'auth', access_token: 'tok' })
    socket.emit({ type: 'auth_ok' })
    await flushMicrotasks()
    return socket
  }

  async function finishBootstrap(socket: MockSocket, states: unknown[] = []): Promise<void> {
    // get_states
    const getStates = socket.sent.find((m) => (m as { type?: string }).type === 'get_states') as {
      id: number
    }
    expect(getStates).toBeTruthy()
    socket.emit({ id: getStates.id, type: 'result', success: true, result: states })
    await flushMicrotasks()
    // subscribe_entities
    const sub = socket.sent.find((m) => (m as { type?: string }).type === 'subscribe_entities') as {
      id: number
    }
    expect(sub).toBeTruthy()
    socket.emit({ id: sub.id, type: 'result', success: true, result: null })
    await flushMicrotasks()
  }

  it('authenticates and sequences command ids', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket, [
      {
        entity_id: 'light.a',
        state: 'on',
        attributes: { friendly_name: 'A' },
      },
    ])
    const ids = socket.sent
      .filter((m) => typeof (m as { id?: number }).id === 'number')
      .map((m) => (m as { id: number }).id)
    expect(ids).toEqual([1, 2])
    expect(session.getEntities().map((e) => e.entityId)).toEqual(['light.a'])
  })

  it('rejects an invalid token', async () => {
    session.retain()
    await flushMicrotasks()
    const socket = sockets[0]!
    await flushMicrotasks()
    socket.emit({ type: 'auth_required' })
    socket.emit({ type: 'auth_invalid', message: 'Invalid access token' })
    await flushMicrotasks()
    expect(session.connectionState).toBe('auth_failed')
  })

  it('applies subscribe_entities diffs', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket)
    const sub = socket.sent.find((m) => (m as { type?: string }).type === 'subscribe_entities') as {
      id: number
    }
    socket.emit({
      id: sub.id,
      type: 'event',
      event: {
        a: { 'light.a': { s: 'off', a: { friendly_name: 'A' } } },
      },
    })
    expect(session.getEntities()[0]?.state).toBe('off')
    socket.emit({
      id: sub.id,
      type: 'event',
      event: { c: { 'light.a': { '+': { s: 'on', lc: 1_700_000_000, c: 'ctx' } } } },
    })
    expect(session.getEntities()[0]).toMatchObject({
      state: 'on',
      attributes: { friendly_name: 'A' },
    })
    socket.emit({ id: sub.id, type: 'event', event: { r: ['light.a'] } })
    expect(session.getEntities()).toEqual([])
  })

  it('falls back to state_changed when subscribe_entities fails', async () => {
    const socket = await connectAuthed()
    const getStates = socket.sent.find((m) => (m as { type?: string }).type === 'get_states') as {
      id: number
    }
    socket.emit({
      id: getStates.id,
      type: 'result',
      success: true,
      result: [
        {
          entity_id: 'light.a',
          state: 'off',
          attributes: { friendly_name: 'A' },
        },
      ],
    })
    await flushMicrotasks()
    const sub = socket.sent.find((m) => (m as { type?: string }).type === 'subscribe_entities') as {
      id: number
    }
    socket.emit({
      id: sub.id,
      type: 'result',
      success: false,
      error: { code: 'unknown_command', message: 'not supported' },
    })
    await flushMicrotasks()
    const fallback = socket.sent.find(
      (m) => (m as { type?: string }).type === 'subscribe_events'
    ) as { id: number; event_type?: string }
    expect(fallback?.event_type).toBe('state_changed')
    socket.emit({ id: fallback.id, type: 'result', success: true, result: null })
    await flushMicrotasks()
    socket.emit({
      id: fallback.id,
      type: 'event',
      event: {
        event_type: 'state_changed',
        data: {
          entity_id: 'light.a',
          new_state: {
            entity_id: 'light.a',
            state: 'on',
            attributes: { friendly_name: 'A' },
          },
        },
      },
    })
    expect(session.getEntities().find((e) => e.entityId === 'light.a')?.state).toBe('on')
  })

  it('reconnects with backoff after the socket drops, then resyncs', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket)
    socket.close()
    await flushMicrotasks()
    expect(session.connectionState).toBe('reconnecting')
    advance(1000)
    await flushMicrotasks()
    expect(sockets).toHaveLength(2)
    const socket2 = await connectAuthed(1)
    await finishBootstrap(socket2, [
      { entity_id: 'light.a', state: 'on', attributes: { friendly_name: 'A' } },
    ])
    expect(session.getEntities()[0]?.entityId).toBe('light.a')
  })

  it('treats two missed pongs as a drop and reconnects', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket)
    // First ping at 20s
    advance(20_000)
    await flushMicrotasks()
    const ping1 = socket.sent.find((m) => (m as { type?: string }).type === 'ping') as {
      id: number
    }
    expect(ping1).toBeTruthy()
    // No pong; second ping window
    advance(20_000)
    await flushMicrotasks()
    const ping2 = [...socket.sent]
      .reverse()
      .find((m) => (m as { type?: string }).type === 'ping') as { id: number }
    expect(ping2?.id).not.toBe(ping1.id)
    // Still no pongs → drop
    advance(20_000)
    await flushMicrotasks()
    expect(socket.readyState).toBe(3)
    advance(1000)
    await flushMicrotasks()
    expect(sockets.length).toBeGreaterThan(1)
  })

  it('closes the socket 30s after the last retain is released', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket)
    session.release()
    advance(29_000)
    expect(socket.readyState).toBe(1)
    advance(1_000)
    await flushMicrotasks()
    expect(socket.readyState).toBe(3)
    expect(session.connectionState).toBe('idle')
  })

  it('correlates call_service results by message id', async () => {
    const socket = await connectAuthed()
    await finishBootstrap(socket)
    const pending = session.callService('light', 'turn_on', { entity_id: 'light.a' })
    await flushMicrotasks()
    const call = socket.sent.find((m) => (m as { type?: string }).type === 'call_service') as {
      id: number
    }
    expect(call).toMatchObject({
      type: 'call_service',
      domain: 'light',
      service: 'turn_on',
      service_data: { entity_id: 'light.a' },
    })
    socket.emit({
      id: call.id,
      type: 'result',
      success: true,
      result: [{ entity_id: 'light.a', state: 'on', attributes: {} }],
    })
    const changed = await pending
    expect(changed[0]?.state).toBe('on')
  })
})
