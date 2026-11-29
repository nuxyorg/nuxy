import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHaClient, normalizeHost, normalizeEntity, mapHaError } from '../utils/ha-client.ts'
import type { HaCredentials, RawHaState } from '../types.ts'

const SAMPLE_STATES: RawHaState[] = [
  {
    entity_id: 'light.kitchen',
    state: 'on',
    attributes: { friendly_name: 'Kitchen Light' },
  },
  {
    entity_id: 'climate.living_room',
    state: 'cool',
    attributes: {
      friendly_name: 'Living AC',
      unit_of_measurement: '°C',
      temperature: 24,
      current_temperature: 26,
    },
  },
]

function makeResponse(body: unknown, opts: { ok?: boolean; status?: number } = {}) {
  const { ok = true, status = ok ? 200 : 500 } = opts
  return {
    ok,
    status,
    text: vi.fn().mockResolvedValue(typeof body === 'string' ? body : JSON.stringify(body)),
    json: vi.fn().mockResolvedValue(typeof body === 'string' ? {} : body),
  }
}

function creds(overrides: Partial<HaCredentials> = {}): HaCredentials {
  return {
    host: 'http://homeassistant.local:8123',
    token: 'test-token',
    ...overrides,
  }
}

describe('normalizeHost', () => {
  it('trims trailing slashes', () => {
    expect(normalizeHost('http://ha.local:8123///')).toBe('http://ha.local:8123')
  })
})

describe('normalizeEntity', () => {
  it('maps friendly_name, domain, and unit', () => {
    expect(normalizeEntity(SAMPLE_STATES[1]!)).toEqual({
      entityId: 'climate.living_room',
      domain: 'climate',
      name: 'Living AC',
      state: 'cool',
      unit: '°C',
      attributes: SAMPLE_STATES[1]!.attributes,
    })
  })

  it('falls back to entity_id when friendly_name is missing', () => {
    expect(
      normalizeEntity({ entity_id: 'switch.tapo_plug', state: 'off', attributes: {} }).name
    ).toBe('switch.tapo_plug')
  })
})

describe('mapHaError', () => {
  it('maps missing host/token to misconfigured', () => {
    expect(mapHaError(new Error('Home Assistant URL is not configured')).state).toBe(
      'misconfigured'
    )
    expect(mapHaError(new Error('Home Assistant access token is not configured')).state).toBe(
      'misconfigured'
    )
  })

  it('maps 401 to auth_failed', () => {
    expect(mapHaError(new Error('Home Assistant auth failed: HTTP 401')).state).toBe('auth_failed')
  })

  it('maps network failures to unreachable', () => {
    const err = new TypeError('fetch failed')
    expect(mapHaError(err).state).toBe('unreachable')
  })
})

describe('createHaClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('probes GET /api/ with Bearer token', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({ message: 'API running.' }))
    vi.stubGlobal('fetch', fetchMock)

    const client = createHaClient(getCredentials)
    await client.probe()

    expect(fetchMock).toHaveBeenCalledWith(
      'http://homeassistant.local:8123/api/',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
        }),
      })
    )
  })

  it('lists and normalizes states', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    const fetchMock = vi.fn().mockResolvedValue(makeResponse(SAMPLE_STATES))
    vi.stubGlobal('fetch', fetchMock)

    const entities = await createHaClient(getCredentials).listStates()

    expect(entities).toHaveLength(2)
    expect(entities[0]).toMatchObject({
      entityId: 'light.kitchen',
      domain: 'light',
      name: 'Kitchen Light',
      state: 'on',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://homeassistant.local:8123/api/states',
      expect.any(Object)
    )
  })

  it('posts services with entity_id merged into data', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    const fetchMock = vi.fn().mockResolvedValue(makeResponse([]))
    vi.stubGlobal('fetch', fetchMock)

    await createHaClient(getCredentials).callService('light', 'turn_on', {
      entity_id: 'light.kitchen',
      brightness: 128,
    })

    expect(fetchMock).toHaveBeenCalledWith(
      'http://homeassistant.local:8123/api/services/light/turn_on',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ entity_id: 'light.kitchen', brightness: 128 }),
      })
    )
  })

  it('returns the states HA changed during a service call', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          makeResponse([{ entity_id: 'light.kitchen', state: 'on', attributes: {} }])
        )
    )
    const changed = await createHaClient(getCredentials).callService('light', 'turn_on', {
      entity_id: 'light.kitchen',
    })
    expect(changed.map((e) => [e.entityId, e.state])).toEqual([['light.kitchen', 'on']])
  })

  it('fetches single entity states and skips missing ones', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).endsWith('/api/states/light.kitchen')
            ? makeResponse({ entity_id: 'light.kitchen', state: 'off', attributes: {} })
            : makeResponse('Not found', { ok: false, status: 404 })
        )
      )
    vi.stubGlobal('fetch', fetchMock)
    const states = await createHaClient(getCredentials).getStates(['light.kitchen', 'light.gone'])
    expect(states.map((e) => e.entityId)).toEqual(['light.kitchen'])
  })

  it('throws auth_failed on HTTP 401', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds())
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(makeResponse('Unauthorized', { ok: false, status: 401 }))
    )

    await expect(createHaClient(getCredentials).probe()).rejects.toThrow(/401/)
  })

  it('rejects empty token before fetching', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds({ token: '  ' }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createHaClient(getCredentials).probe()).rejects.toThrow(/access token/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects empty host before fetching', async () => {
    const getCredentials = vi.fn().mockResolvedValue(creds({ host: '   ' }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createHaClient(getCredentials).probe()).rejects.toThrow(/URL is not configured/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
