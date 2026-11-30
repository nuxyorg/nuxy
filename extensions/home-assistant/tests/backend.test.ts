import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { type CoreContext } from '@nuxyorg/extension-sdk'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import type { HaStatusResult, RawHaState } from '../types.ts'

const SAMPLE_STATES: RawHaState[] = [
  {
    entity_id: 'light.kitchen',
    state: 'on',
    attributes: { friendly_name: 'Kitchen Light' },
  },
  {
    entity_id: 'switch.tapo_plug',
    state: 'off',
    attributes: { friendly_name: 'Tapo Plug' },
  },
  {
    entity_id: 'sensor.ignored',
    state: '21',
    attributes: { friendly_name: 'Ignored Sensor', unit_of_measurement: '°C' },
  },
  {
    entity_id: 'climate.ac',
    state: 'cool',
    attributes: { friendly_name: 'AC', temperature: 24, unit_of_measurement: '°C' },
  },
  {
    entity_id: 'sensor.ac_humidity',
    state: '39',
    attributes: { friendly_name: 'AC Humidity', unit_of_measurement: '%' },
  },
  {
    entity_id: 'sensor.ac_pm10',
    state: '69',
    attributes: { friendly_name: 'AC PM10', unit_of_measurement: 'µg/m³' },
  },
  {
    entity_id: 'switch.ac_display',
    state: 'on',
    attributes: { friendly_name: 'AC Display' },
  },
  {
    entity_id: 'lock.front',
    state: 'locked',
    attributes: { friendly_name: 'Front Door' },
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

function mockFetchRouter(
  opts: { states?: RawHaState[]; probeOk?: boolean; authOk?: boolean; extras?: string[] } = {}
): ReturnType<typeof vi.fn> {
  const { states = SAMPLE_STATES, probeOk = true, authOk = true } = opts

  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (!authOk) return Promise.resolve(makeResponse('Unauthorized', { ok: false, status: 401 }))
    if (String(url).endsWith('/api/')) {
      if (!probeOk) return Promise.resolve(makeResponse('down', { ok: false, status: 503 }))
      return Promise.resolve(makeResponse({ message: 'API running.' }))
    }
    if (String(url).endsWith('/api/states')) {
      return Promise.resolve(makeResponse(states))
    }
    if (String(url).endsWith('/api/template')) {
      return Promise.resolve(makeResponse(JSON.stringify(opts.extras ?? [])))
    }
    const single = /\/api\/states\/(.+)$/.exec(String(url))
    if (single) {
      const found = states.find((s) => s.entity_id === single[1])
      return Promise.resolve(
        found ? makeResponse(found) : makeResponse('Not found', { ok: false, status: 404 })
      )
    }
    if (String(url).includes('/api/services/')) {
      return Promise.resolve(makeResponse([]))
    }
    throw new Error(`Unexpected fetch: ${String(url)}`)
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('home-assistant backend', () => {
  let core: CoreContext
  let handlers: Record<string, (payload?: unknown) => Promise<unknown>>
  let publicChannels: Set<string>

  beforeEach(() => {
    ;({ core, handlers, publicChannels } = createMockCore({
      shell: {
        open: vi.fn().mockResolvedValue(undefined),
      },
      settings: {
        read: vi.fn().mockImplementation(async (key: string) => {
          if (key === 'host') return 'http://homeassistant.local:8123'
          if (key === 'token') return 'test-token'
          if (key === 'domains') return 'light,switch,climate,cover,fan,lock,input_boolean'
          if (key === 'refreshSeconds') return '5'
          return null
        }),
      },
    }))
    register(core)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('registers as a tool', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'home-assistant' })
  })

  it('registers as an omnibar provider', () => {
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'home-assistant' })
  })

  it('exposes getStatus and the omnibar channels publicly', () => {
    expect(publicChannels).toEqual(
      new Set([
        'getStatus',
        'eval',
        'ha:toggle',
        'ha:open',
        'ha:command',
        'media.list',
        'media.control',
      ])
    )
  })

  describe('eval (omnibar)', () => {
    const BEDROOM: RawHaState = {
      entity_id: 'light.bedroom',
      state: 'off',
      attributes: { friendly_name: 'Bedroom Light' },
    }

    it('returns matching entities as provider items', async () => {
      mockFetchRouter({ states: [...SAMPLE_STATES, BEDROOM] })
      const res = (await handlers.eval({ text: 'bedroom light' })) as {
        items: Array<{ title: string; execute: { channel: string; payload: unknown } }>
      }
      expect(res.items.map((i) => i.title)).toEqual(['Bedroom Light'])
      expect(res.items[0]!.execute).toEqual({
        channel: 'ha:toggle',
        payload: { entityId: 'light.bedroom' },
      })
    })

    it('skips the network for short text and glance calls', async () => {
      const fetchMock = mockFetchRouter()
      expect(await handlers.eval({ text: 'b' })).toEqual({ items: [] })
      expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('returns no items instead of throwing when HA is unreachable', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')))
      expect(await handlers.eval({ text: 'kitchen' })).toEqual({ items: [] })
    })

    it('returns no items when not configured', async () => {
      const fetchMock = mockFetchRouter()
      core.settings.read = vi.fn().mockImplementation(async (key: string) => {
        if (key === 'host') return 'http://homeassistant.local:8123'
        if (key === 'token') return ''
        return null
      })
      expect(await handlers.eval({ text: 'kitchen' })).toEqual({ items: [] })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('caches states between keystrokes', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.eval({ text: 'ki' })
      await handlers.eval({ text: 'kit' })
      await handlers.eval({ text: 'kitchen' })
      const stateCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/states'))
      expect(stateCalls.length).toBe(1)
    })
  })

  describe('ha:toggle / ha:open', () => {
    it('toggles the entity and refreshes the cache', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.eval({ text: 'kitchen' })
      await handlers['ha:toggle']({ entityId: 'light.kitchen' })
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/services/light/toggle'))).toBe(
        true
      )
      await handlers.eval({ text: 'kitchen' })
      const stateCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/states'))
      expect(stateCalls.length).toBe(2)
    })

    it('rejects an invalid entity id', async () => {
      mockFetchRouter()
      await expect(handlers['ha:toggle']({ entityId: 'nope' })).rejects.toThrow()
    })

    it('opens the tool with the entity query', async () => {
      expect(await handlers['ha:open']({ query: 'AC' })).toEqual({
        toolId: 'com.nuxy.home-assistant',
        query: 'AC',
      })
    })
  })

  describe('getStatus', () => {
    it('returns ready with entity count', async () => {
      mockFetchRouter()
      const result = (await handlers.getStatus()) as HaStatusResult
      expect(result.state).toBe('ready')
      expect(result.host).toBe('http://homeassistant.local:8123')
      expect(result.entityCount).toBe(4)
    })

    it('returns auth_failed on 401', async () => {
      mockFetchRouter({ authOk: false })
      const result = (await handlers.getStatus()) as HaStatusResult
      expect(result.state).toBe('auth_failed')
    })

    it('returns misconfigured when token is empty', async () => {
      core.settings.read = vi.fn().mockImplementation(async (key: string) => {
        if (key === 'host') return 'http://homeassistant.local:8123'
        if (key === 'token') return ''
        return null
      })
      const result = (await handlers.getStatus()) as HaStatusResult
      expect(result.state).toBe('misconfigured')
    })
  })

  describe('list', () => {
    it('returns allowlisted normalized entities', async () => {
      mockFetchRouter()
      const result = (await handlers.list()) as Array<{
        entityId: string
        name: string
        related?: Array<{ key: string; display: string }>
      }>
      expect(result.map((e) => e.entityId).sort()).toEqual([
        'climate.ac',
        'light.kitchen',
        'lock.front',
        'switch.tapo_plug',
      ])
      expect(result.find((e) => e.entityId === 'light.kitchen')?.name).toBe('Kitchen Light')
      expect(result.find((e) => e.entityId === 'climate.ac')?.related).toEqual([
        {
          entityId: 'sensor.ac_pm10',
          key: 'pm10',
          name: 'PM10',
          state: '69',
          unit: 'µg/m³',
          display: '69 µg/m³',
        },
        {
          entityId: 'sensor.ac_humidity',
          key: 'humidity',
          name: 'Humidity',
          state: '39',
          unit: '%',
          display: '39 %',
        },
      ])
    })

    it('lists ACs first with same-device switches folded into the card', async () => {
      mockFetchRouter()
      const result = (await handlers.list()) as Array<{
        entityId: string
        linked?: Array<{ entityId: string; name: string }>
      }>
      expect(result[0]?.entityId).toBe('climate.ac')
      expect(result.some((e) => e.entityId === 'switch.ac_display')).toBe(false)
      expect(result[0]?.linked).toEqual([
        expect.objectContaining({ entityId: 'switch.ac_display', name: 'Display' }),
      ])
    })

    it('attaches SmartThings Extras entities to their AC, outside the allowlist', async () => {
      mockFetchRouter({
        states: [
          ...SAMPLE_STATES,
          {
            entity_id: 'select.ac_vertical_airflow',
            state: 'swing',
            attributes: { friendly_name: 'AC Vertical airflow', options: ['swing', 'fixed'] },
          },
          {
            entity_id: 'switch.ac_auto_dry',
            state: 'off',
            attributes: { friendly_name: 'AC Auto dry' },
          },
          {
            entity_id: 'sensor.ac_outdoor_temperature',
            state: '12',
            attributes: { friendly_name: 'AC Outdoor temperature', unit_of_measurement: '°C' },
          },
        ],
        extras: [
          'select.ac_vertical_airflow',
          'switch.ac_auto_dry',
          'sensor.ac_outdoor_temperature',
        ],
      })
      const result = (await handlers.list()) as Array<{
        entityId: string
        linked?: Array<{ entityId: string }>
        related?: Array<{ entityId: string }>
        extras?: Array<{ entityId: string }>
      }>
      const ac = result.find((e) => e.entityId === 'climate.ac')!
      expect(ac.extras?.map((e) => e.entityId).sort()).toEqual([
        'select.ac_vertical_airflow',
        'sensor.ac_outdoor_temperature',
        'switch.ac_auto_dry',
      ])
      // Not duplicated as Controls toggles, sensor metrics or standalone tiles.
      expect(ac.linked?.map((e) => e.entityId)).toEqual(['switch.ac_display'])
      expect(ac.related?.some((m) => m.entityId === 'sensor.ac_outdoor_temperature')).toBe(false)
      expect(result.some((e) => e.entityId === 'switch.ac_auto_dry')).toBe(false)
    })

    it('filters by query payload', async () => {
      mockFetchRouter()
      const result = (await handlers.list({ query: 'tapo' })) as Array<{ entityId: string }>
      expect(result.map((e) => e.entityId)).toEqual(['switch.tapo_plug'])
    })
  })

  describe('callService', () => {
    it('posts to the HA services endpoint', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.callService({
        entityId: 'light.kitchen',
        domain: 'light',
        service: 'turn_on',
        data: { brightness: 200 },
      })
      const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/services/light/turn_on'))
      expect(call?.[1]?.body).toBe(JSON.stringify({ entity_id: 'light.kitchen', brightness: 200 }))
    })
  })

  describe('states', () => {
    it('returns current states for the requested entity ids', async () => {
      mockFetchRouter()
      const result = (await handlers.states({ entityIds: ['switch.ac_display'] })) as Array<{
        entityId: string
        state: string
      }>
      expect(result).toEqual([
        expect.objectContaining({ entityId: 'switch.ac_display', state: 'on' }),
      ])
    })

    it('rejects invalid entity ids', async () => {
      mockFetchRouter()
      await expect(handlers.states({ entityIds: ['../api/config'] })).rejects.toThrow(/entity id/)
    })
  })

  describe('toggle / turnOn / turnOff', () => {
    it('toggles a light via domain.toggle', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.toggle({ entityId: 'light.kitchen' })
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/services/light/toggle'))
      ).toBe(true)
    })

    it('unlocks a locked lock on toggle', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.toggle({ entityId: 'lock.front' })
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/services/lock/unlock'))
      ).toBe(true)
    })
  })

  describe('setClimate', () => {
    it('sets temperature', async () => {
      const fetchMock = mockFetchRouter()
      await handlers.setClimate({ entityId: 'climate.ac', temperature: 23 })
      const call = fetchMock.mock.calls.find(([u]) =>
        String(u).endsWith('/api/services/climate/set_temperature')
      )
      expect(call?.[1]?.body).toBe(JSON.stringify({ entity_id: 'climate.ac', temperature: 23 }))
    })
  })

  describe('getRefreshSeconds', () => {
    it('always returns 0 (live updates replace the refresh interval)', async () => {
      expect(await handlers.getRefreshSeconds()).toBe(0)
    })
  })

  describe('openUi', () => {
    it('opens the configured host in the system browser', async () => {
      await handlers.openUi()
      expect(core.shell.open).toHaveBeenCalledWith('http://homeassistant.local:8123')
    })

    it('strips trailing slashes from the host', async () => {
      core.settings.read = vi.fn().mockImplementation(async (key: string) => {
        if (key === 'host') return 'http://127.0.0.1:8123///'
        if (key === 'token') return 'test-token'
        return null
      })
      await handlers.openUi()
      expect(core.shell.open).toHaveBeenCalledWith('http://127.0.0.1:8123')
    })
  })

  describe('getLayout / setLayout', () => {
    it('returns an empty layout when nothing is stored', async () => {
      expect(await handlers.getLayout()).toEqual({ version: 2, items: {} })
    })

    it('persists a normalized layout', async () => {
      const saved = (await handlers.setLayout({
        version: 2,
        items: {
          'light.a': { col: 2, row: 1 },
          bad: { col: 0, row: 1 },
        },
      })) as { version: number; items: Record<string, unknown> }
      expect(saved).toEqual({ version: 2, items: { 'light.a': { col: 2, row: 1 } } })
      expect(core.storage.write).toHaveBeenCalledWith('layout.json', saved)
      ;(core.storage.read as ReturnType<typeof vi.fn>).mockResolvedValueOnce(saved)
      expect(await handlers.getLayout()).toEqual(saved)
    })
  })
})
