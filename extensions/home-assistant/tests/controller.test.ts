import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      setShellResetPaused: vi.fn(),
    },
    window: {
      setBlurSuppressed: vi.fn(),
      setBlurSuppressedSync: vi.fn().mockResolvedValue({ suppressed: true }),
      clearBlurSuppressed: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import type { HaEntity } from '../types.ts'
import { HomeAssistantController, optimisticEntityState } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function makeEntity(overrides: Partial<HaEntity> = {}): HaEntity {
  return {
    entityId: 'light.kitchen',
    domain: 'light',
    name: 'Kitchen Light',
    state: 'on',
    attributes: {},
    ...overrides,
  }
}

function mockInvoke(impl: (channel: string, payload?: unknown) => unknown): void {
  const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
  ipcInvoke.mockImplementation(async (_extId: string, channel: string, payload?: unknown) => {
    if (channel === 'getExtensionTranslations') {
      return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
    }
    try {
      return { success: true, data: await impl(channel, payload) }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })
}

function findAction(actions: ShellAction[], id: string): ShellAction | undefined {
  return flattenShellActions(actions).find((a) => a.id === id)
}

describe('optimisticEntityState', () => {
  it('flips on/off for toggle', () => {
    expect(optimisticEntityState(makeEntity({ state: 'on' }), 'toggle')).toEqual({ state: 'off' })
    expect(optimisticEntityState(makeEntity({ state: 'off' }), 'toggle')).toEqual({ state: 'on' })
  })

  it('bumps climate target temperature optimistically', () => {
    expect(
      optimisticEntityState(
        makeEntity({
          entityId: 'climate.ac',
          domain: 'climate',
          state: 'cool',
          attributes: { temperature: 22, target_temp_step: 0.5 },
        }),
        'warmer'
      )
    ).toEqual({ attributes: { temperature: 22.5, target_temp_step: 0.5 } })
  })
})

describe('HomeAssistantController', () => {
  let controller: HomeAssistantController

  beforeEach(() => {
    vi.useFakeTimers()
    mockInvoke((channel) => {
      if (channel === 'list') {
        return [
          makeEntity(),
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'cool',
            attributes: { temperature: 22, target_temp_step: 1 },
          }),
          makeEntity({
            entityId: 'cover.garage',
            domain: 'cover',
            name: 'Garage',
            state: 'closed',
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') return undefined
      throw new Error(`Unexpected channel: ${channel}`)
    })
    controller = new HomeAssistantController(() => {})
  })

  afterEach(() => {
    controller.disconnect()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('openUi invokes the openUi channel', async () => {
    const calls: string[] = []
    mockInvoke((channel) => {
      if (channel === 'list') return [makeEntity()]
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'openUi') {
        calls.push(channel)
        return undefined
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    const openUi = findAction(controller.getKeyActions(), 'ha-open-ui')
    expect(openUi?.showInMenu).toBe(true)
    openUi!.handler!()
    await vi.waitFor(() => expect(calls).toEqual(['openUi']))
  })

  it('loads entities on connect', async () => {
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(3))
    expect(controller.state.loading).toBe(false)
    expect(controller.state.error).toBeNull()
  })

  it('filters entities by query', async () => {
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities.length).toBe(3))
    controller.setQuery('garage')
    expect(controller.filteredEntities.map((e) => e.entityId)).toEqual(['cover.garage'])
  })

  it('maps connection errors', async () => {
    mockInvoke((channel) => {
      if (channel === 'getExtensionTranslations') {
        return { locale: 'en', dir: 'ltr', translations: enTranslations }
      }
      if (channel === 'list') throw new Error('Home Assistant access token is not configured')
      if (channel === 'getRefreshSeconds') return 0
      return undefined
    })
    // Remock properly through success wrapper
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'list') {
        return { success: false, error: 'Home Assistant access token is not configured' }
      }
      if (channel === 'getRefreshSeconds') return { success: true, data: 0 }
      return { success: true, data: undefined }
    })

    const c = new HomeAssistantController(() => {})
    c.connect()
    await vi.waitFor(() => expect(c.state.error).toBeTruthy())
    expect(c.state.connectionState).toBe('misconfigured')
    c.disconnect()
  })

  it('runs primary toggle via callService', async () => {
    const calls: unknown[] = []
    mockInvoke((channel, payload) => {
      if (channel === 'list') return [makeEntity()]
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') {
        calls.push(payload)
        return undefined
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    controller.setSelectedIndex(0)

    const primary = findAction(controller.getKeyActions(), 'ha-primary')
    expect(primary).toBeTruthy()
    primary!.handler!()

    await vi.waitFor(() => expect(calls.length).toBe(1))
    expect(calls[0]).toEqual({
      entityId: 'light.kitchen',
      domain: 'light',
      service: 'toggle',
      data: { entity_id: 'light.kitchen' },
    })
  })

  it('Enter focuses climate card; arrows move controls; Esc exits', async () => {
    mockInvoke((channel) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'cool',
            attributes: {
              temperature: 22,
              target_temp_step: 1,
              hvac_modes: ['off', 'cool', 'heat'],
              fan_modes: ['auto', 'low'],
              preset_modes: ['none', 'sleep'],
            },
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') return undefined
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    controller.setSelectedIndex(0)

    expect(findAction(controller.getKeyActions(), 'ha-warmer')?.activeOn?.()).toBe(false)

    const primary = findAction(controller.getKeyActions(), 'ha-primary')
    expect(primary?.activeOn?.()).toBe(true)
    primary!.handler!()
    expect(controller.state.detailEntityId).toBe('climate.ac')
    expect(controller.state.climateFocusRow).toBe(0)
    expect(controller.state.climateFocusCol).toBe(0)

    expect(findAction(controller.getKeyActions(), 'ha-climate-nav-right')).toBeTruthy()
    controller.moveClimateFocus('right')
    expect(controller.state.climateFocusCol).toBe(1) // warmer
    controller.moveClimateFocus('right')
    expect(controller.state.climateFocusCol).toBe(2) // fan:low (top band)
    controller.moveClimateFocus('down')
    expect(controller.state.climateFocusRow).toBe(1) // hvac row

    const back = findAction(controller.getKeyActions(), 'ha-back')
    expect(back?.activeOn?.()).toBe(true)
    back!.handler!()
    expect(controller.state.detailEntityId).toBeNull()
  })

  it('toggles climate sensors from the action menu while in detail', async () => {
    mockInvoke((channel) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'heat',
            related: [
              {
                entityId: 'sensor.ac_pm10',
                key: 'pm10',
                name: 'PM10',
                state: '69',
                unit: 'µg/m³',
                display: '69 µg/m³',
              },
            ],
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    controller.setSelectedIndex(0)

    expect(findAction(controller.getKeyActions(), 'ha-toggle-sensors')?.showInMenu).toBeFalsy()
    controller.enterDetail('climate.ac')
    expect(controller.state.showClimateSensors).toBe(false)

    const toggle = findAction(controller.getKeyActions(), 'ha-toggle-sensors')
    expect(toggle?.showInMenu).toBe(true)
    expect(toggle?.label).toMatch(/show sensors/i)
    toggle!.handler!()
    expect(controller.state.showClimateSensors).toBe(true)
    expect(findAction(controller.getKeyActions(), 'ha-toggle-sensors')?.label).toMatch(
      /hide sensors/i
    )
  })

  it('warms climate with + key only while detail is open', async () => {
    const calls: unknown[] = []
    mockInvoke((channel, payload) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'cool',
            attributes: { temperature: 22, target_temp_step: 1 },
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') {
        calls.push(payload)
        return undefined
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    controller.setSelectedIndex(0)
    controller.enterDetail('climate.ac')

    const warmer = findAction(controller.getKeyActions(), 'ha-warmer')
    expect(warmer?.activeOn?.()).toBe(true)
    warmer!.handler!()

    await vi.waitFor(() => expect(calls.length).toBe(1))
    expect(calls[0]).toMatchObject({
      domain: 'climate',
      service: 'set_temperature',
      data: { entity_id: 'climate.ac', temperature: 23 },
    })
  })

  it('sets climate hvac / fan / preset via callService', async () => {
    const calls: unknown[] = []
    const climate = makeEntity({
      entityId: 'climate.ac',
      domain: 'climate',
      name: 'AC',
      state: 'cool',
      attributes: {
        temperature: 22,
        hvac_modes: ['off', 'cool', 'heat'],
        fan_modes: ['auto', 'low'],
        fan_mode: 'auto',
        preset_modes: ['none', 'sleep'],
        preset_mode: 'none',
      },
    })
    mockInvoke((channel, payload) => {
      if (channel === 'list') return [climate]
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') {
        calls.push(payload)
        return undefined
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))

    await controller.setClimateHvacMode(climate, 'heat')
    await controller.setClimateFanMode(climate, 'low')
    await controller.setClimatePresetMode(climate, 'sleep')

    expect(calls).toEqual([
      {
        entityId: 'climate.ac',
        domain: 'climate',
        service: 'set_hvac_mode',
        data: { entity_id: 'climate.ac', hvac_mode: 'heat' },
      },
      {
        entityId: 'climate.ac',
        domain: 'climate',
        service: 'set_fan_mode',
        data: { entity_id: 'climate.ac', fan_mode: 'low' },
      },
      {
        entityId: 'climate.ac',
        domain: 'climate',
        service: 'set_preset_mode',
        data: { entity_id: 'climate.ac', preset_mode: 'sleep' },
      },
    ])
  })

  it('starts polling when refreshSeconds > 0', async () => {
    const listCalls: number[] = []
    mockInvoke((channel) => {
      if (channel === 'list') {
        listCalls.push(Date.now())
        return [makeEntity()]
      }
      if (channel === 'getRefreshSeconds') return 5
      if (channel === 'callService') return undefined
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(listCalls.length).toBe(1))
    await vi.advanceTimersByTimeAsync(5000)
    await vi.waitFor(() => expect(listCalls.length).toBeGreaterThanOrEqual(2))
  })
})
