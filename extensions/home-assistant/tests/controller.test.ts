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
import { HomeAssistantController, resetEntitySnapshot } from '../controller.ts'
import { CONFIRM_TIMEOUT_MS } from '../utils/pending.ts'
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

describe('HomeAssistantController', () => {
  let controller: HomeAssistantController

  beforeEach(() => {
    resetEntitySnapshot()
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

  it('reopening shows the last known entities at once, then refreshes them', async () => {
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(3))
    controller.disconnect()

    let release: (v: unknown) => void = () => {}
    mockInvoke((channel) => {
      if (channel === 'list') return new Promise((r) => (release = r))
      if (channel === 'getRefreshSeconds') return 0
      throw new Error(`Unexpected channel: ${channel}`)
    })
    const second = new HomeAssistantController(() => {})
    second.connect()
    // No loading screen: the snapshot is there before HA answers.
    expect(second.state.loading).toBe(false)
    expect(second.state.entities).toHaveLength(3)
    release([makeEntity({ state: 'off' })])
    await vi.waitFor(() => expect(second.state.entities).toHaveLength(1))
    second.disconnect()
  })

  it('the first open (no snapshot) is loading', () => {
    mockInvoke(() => new Promise(() => {}))
    controller.connect()
    expect(controller.state.loading).toBe(true)
    expect(controller.state.entities).toEqual([])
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
      service: 'turn_off',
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
    const focused = () =>
      controller.climateControlRows()[controller.state.climateFocusRow]![
        controller.state.climateFocusCol
      ]!.id
    expect(focused()).toBe('temp') // the gauge is focused first

    expect(findAction(controller.getKeyActions(), 'ha-climate-nav-right')).toBeTruthy()
    controller.moveClimateFocus('down')
    expect(focused()).toBe('fan:low')
    controller.moveClimateFocus('right')
    expect(focused()).toBe('fan:auto')
    controller.moveClimateFocus('down')
    expect(focused()).toBe('hvac:heat')

    const back = findAction(controller.getKeyActions(), 'ha-back')
    expect(back?.activeOn?.()).toBe(true)
    back!.handler!()
    expect(controller.state.detailEntityId).toBeNull()
  })

  it('toggles a linked AC switch from inside the climate card', async () => {
    const calls: unknown[] = []
    mockInvoke((channel, payload) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'cool',
            attributes: { hvac_modes: ['off', 'cool'] },
            linked: [
              makeEntity({ entityId: 'switch.ac_display', domain: 'switch', name: 'Display' }),
            ],
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'callService') {
        calls.push(payload)
        return new Promise(() => {}) // keep optimistic state observable
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
    controller.enterDetail('climate.ac', 'linked:switch.ac_display')
    controller.activateFocusedClimateControl()

    expect(controller.state.entities[0]!.linked![0]!.state).toBe('off')
    expect(calls).toEqual([
      expect.objectContaining({
        entityId: 'switch.ac_display',
        domain: 'switch',
        service: 'turn_off',
      }),
    ])
    expect(controller.isPending('switch.ac_display', 'linked:switch.ac_display')).toBe(true)
  })

  describe('slow devices', () => {
    function setup(opts: { reportedState: () => string }) {
      const channels: string[] = []
      mockInvoke((channel, payload) => {
        channels.push(channel)
        if (channel === 'list') return [makeEntity({ state: opts.reportedState() })]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'callService') return []
        if (channel === 'states') {
          expect(payload).toEqual({ entityIds: ['light.kitchen'] })
          return [makeEntity({ state: opts.reportedState() })]
        }
        throw new Error(`Unexpected channel: ${channel}`)
      })
      return channels
    }

    it('keeps the new state with a busy indicator while HA still reports the old one', async () => {
      let reported = 'on'
      setup({ reportedState: () => reported })
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))

      await controller.runAction(controller.state.entities[0]!, 'toggle')
      expect(controller.state.entities[0]!.state).toBe('off')
      expect(controller.isPending('light.kitchen')).toBe(true)

      // A stale full refresh must not flip it back.
      await controller.refresh()
      expect(controller.state.entities[0]!.state).toBe('off')
      await vi.advanceTimersByTimeAsync(2000)
      expect(controller.state.entities[0]!.state).toBe('off')
      expect(controller.isPending('light.kitchen')).toBe(true)

      reported = 'off'
      await vi.advanceTimersByTimeAsync(3000)
      expect(controller.isPending('light.kitchen')).toBe(false)
      expect(controller.state.actionError).toBeNull()
    })

    it('shows the real state and an error when HA never confirms', async () => {
      setup({ reportedState: () => 'on' })
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))

      await controller.runAction(controller.state.entities[0]!, 'toggle')
      await vi.advanceTimersByTimeAsync(CONFIRM_TIMEOUT_MS + 3000)

      expect(controller.isPending('light.kitchen')).toBe(false)
      expect(controller.state.entities[0]!.state).toBe('on')
      expect(controller.state.actionError).toContain('Kitchen Light')
    })

    it('applies states returned by the service call right away', async () => {
      mockInvoke((channel) => {
        if (channel === 'list') return [makeEntity({ state: 'on' })]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'callService') return [makeEntity({ state: 'off' })]
        throw new Error(`Unexpected channel: ${channel}`)
      })
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      await controller.runAction(controller.state.entities[0]!, 'toggle')
      expect(controller.isPending('light.kitchen')).toBe(false)
      expect(controller.state.entities[0]!.state).toBe('off')
    })

    it('drops the pending change and reports the error when the call fails', async () => {
      mockInvoke((channel) => {
        if (channel === 'list') return [makeEntity({ state: 'on' })]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'callService') throw new Error('HTTP 500')
        throw new Error(`Unexpected channel: ${channel}`)
      })
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      await controller.runAction(controller.state.entities[0]!, 'toggle')
      expect(controller.isPending('light.kitchen')).toBe(false)
      expect(controller.state.entities[0]!.state).toBe('on')
      expect(controller.state.actionError).toContain('HTTP 500')
    })
  })

  describe('AC card editing', () => {
    const SAMSUNG_PRESETS = [
      'none',
      'sleep',
      'quiet',
      'smart',
      'boost',
      'motion_indirect',
      'wind_free',
      'wind_free_sleep',
      'dry_comfort',
    ]
    function samsungAc(state: string, preset = 'none'): HaEntity {
      return makeEntity({
        entityId: 'climate.ac',
        domain: 'climate',
        name: 'AC',
        state,
        attributes: {
          temperature: 22,
          target_temp_step: 0.5,
          hvac_modes: ['off', 'auto', 'cool', 'dry', 'heat', 'fan_only'],
          preset_modes: SAMSUNG_PRESETS,
          preset_mode: preset,
        },
      })
    }
    function setup(entity: HaEntity): unknown[] {
      const calls: unknown[] = []
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [entity]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'callService') {
          calls.push(payload)
          return []
        }
        if (channel === 'states') return [entity]
        throw new Error(`Unexpected channel: ${channel}`)
      })
      return calls
    }
    const act = (id: string) => findAction(controller.getKeyActions(), id)

    it('Enter on the temperature starts editing; arrows adjust; one call after a pause', async () => {
      const calls = setup(samsungAc('heat'))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'temp')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('temp')
      expect(act('ha-climate-nav-right')?.activeOn?.()).toBe(false)

      act('ha-temp-adjust-right')!.handler!()
      act('ha-temp-adjust-right')!.handler!()
      act('ha-temp-adjust-up')!.handler!()
      act('ha-temp-adjust-left')!.handler!()
      expect(controller.state.entities[0]!.attributes.temperature).toBe(23)
      expect(calls).toEqual([])

      await vi.advanceTimersByTimeAsync(700)
      expect(calls).toEqual([
        expect.objectContaining({
          service: 'set_temperature',
          data: { entity_id: 'climate.ac', temperature: 23 },
        }),
      ])

      // Esc leaves editing but stays in the card.
      act('ha-edit-done')!.handler!()
      expect(controller.state.climateEdit).toBeNull()
      expect(controller.state.detailEntityId).toBe('climate.ac')
    })

    it('Enter while editing sends the pending temperature right away', async () => {
      const calls = setup(samsungAc('cool'))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'temp')
      act('ha-primary')!.handler!()
      act('ha-temp-adjust-left')!.handler!()
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.climateEdit).toBeNull()
      expect(calls).toEqual([
        expect.objectContaining({ data: { entity_id: 'climate.ac', temperature: 21.5 } }),
      ])
      await vi.advanceTimersByTimeAsync(1000)
      expect(calls).toHaveLength(1)
    })

    it('preset cards: only allowed presets; Enter turns one on', async () => {
      const calls = setup(samsungAc('heat', 'quiet'))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      const ids = controller
        .climateControlRows(controller.state.entities[0])
        .flat()
        .filter((c) => c.kind === 'preset')
        .map((c) => c.id)
      // Heat (built-in Samsung rules): Quiet, Eco, Fast — no WindFree / Dry Comfort cards.
      expect(ids).toEqual(['preset:quiet', 'preset:smart', 'preset:boost'])

      controller.enterDetail('climate.ac', 'preset:boost')
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({ data: { entity_id: 'climate.ac', preset_mode: 'boost' } }),
      ])
    })

    it('Purify shows a single WindFree card; Enter on the active card turns it off', async () => {
      const calls = setup(samsungAc('fan_only', 'wind_free'))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'preset:wind_free')
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({ data: { entity_id: 'climate.ac', preset_mode: 'none' } }),
      ])
    })
  })

  describe('SmartThings Extras in the AC card', () => {
    function x(id: string, state: string, attributes: Record<string, unknown> = {}): HaEntity {
      return makeEntity({ entityId: id, domain: id.split('.')[0]!, name: id, state, attributes })
    }
    function acWithExtras(overrides: Partial<Record<string, string>> = {}): HaEntity {
      return makeEntity({
        entityId: 'climate.ac',
        domain: 'climate',
        name: 'AC',
        state: 'heat',
        attributes: { hvac_modes: ['off', 'heat'], temperature: 22 },
        extras: [
          x('select.ac_vertical_airflow', overrides.v ?? 'fixed', { options: ['swing', 'fixed'] }),
          x('select.ac_vertical_position', overrides.vp ?? '3', {
            options: ['1', '2', '3', '4', '5', '6'],
          }),
          x('select.ac_horizontal_airflow', overrides.h ?? 'fixed', {
            options: ['swing', 'fixed'],
          }),
          x('select.ac_horizontal_position', overrides.hp ?? '5', {
            options: ['1', '2', '3', '4', '5'],
          }),
          x('select.ac_ai_motion_wind', 'off', {
            options: ['off', 'surround', 'longReach', 'down'],
            available_options: ['off', 'surround', 'down'],
          }),
          x('switch.ac_auto_dry', 'off'),
          x('select.ac_motion_wind_direction', 'indirect', { options: ['indirect', 'direct'] }),
          x('number.ac_room_size', '16.5', { min: 5, max: 100, step: 0.5 }),
          x('button.ac_filter_reset', 'unknown'),
        ],
      })
    }
    function setup(entity: HaEntity): unknown[] {
      const calls: unknown[] = []
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [entity]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'callService') {
          calls.push(payload)
          return []
        }
        if (channel === 'states') return []
        throw new Error(`Unexpected channel: ${channel}`)
      })
      return calls
    }
    const act = (id: string) => findAction(controller.getKeyActions(), id)
    const extra = (id: string) =>
      controller.state.entities[0]!.extras!.find((e) => e.entityId === id)!

    it('in the air-flow popover, V locks/unlocks the vertical axis', async () => {
      const calls = setup(acWithExtras({ v: 'swing' }))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      // The popover opens even when an axis swings; V locks/unlocks the vertical axis.
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('airflow')
      act('ha-air-lock-v')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(extra('select.ac_vertical_airflow').state).toBe('fixed')
      expect(calls).toEqual([
        expect.objectContaining({
          service: 'select_option',
          data: { entity_id: 'select.ac_vertical_airflow', option: 'fixed' },
        }),
      ])
    })

    it('the pad moves both axes with arrows and sends each axis once after a pause', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('airflow')
      act('ha-airflow-adjust-up')!.handler!() // vertical 3 → 2
      act('ha-airflow-adjust-up')!.handler!() // → 1 (one more ↑ would go to the lock)
      act('ha-airflow-adjust-right')!.handler!() // horizontal clamps at 5
      act('ha-airflow-adjust-left')!.handler!() // → 4
      expect(extra('select.ac_vertical_position').state).toBe('1')
      expect(extra('select.ac_horizontal_position').state).toBe('4')
      expect(calls).toEqual([])
      await vi.advanceTimersByTimeAsync(700)
      expect(calls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            data: { entity_id: 'select.ac_vertical_position', option: '1' },
          }),
          expect.objectContaining({
            data: { entity_id: 'select.ac_horizontal_position', option: '4' },
          }),
        ])
      )
      expect(calls).toHaveLength(2)
    })

    it('a swinging axis does not move on the pad', async () => {
      const calls = setup(acWithExtras({ h: 'swing' }))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      act('ha-airflow-adjust-left')!.handler!()
      await vi.advanceTimersByTimeAsync(700)
      expect(calls).toEqual([])
    })

    it('AI wind cards: only modes available now; Enter picks one', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      const ids = controller
        .climateControlRows(controller.state.entities[0])
        .flat()
        .filter((c) => c.kind === 'wind')
        .map((c) => c.id)
      expect(ids).toEqual(['wind:surround', 'wind:down']) // longReach not offered; off = none
      controller.enterDetail('climate.ac', 'wind:down')
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({
          data: { entity_id: 'select.ac_ai_motion_wind', option: 'down' },
        }),
      ])
    })

    it('arrows reach the locks from the pad edges; Enter on a lock toggles it', async () => {
      // vertical fixed at 1 (top), horizontal fixed at 5 → ↑ spills to the horizontal lock.
      const calls = setup(acWithExtras({ vp: '1', hp: '1' }))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      expect(controller.state.airFocus).toBe('pad')

      act('ha-airflow-adjust-up')!.handler!()
      expect(controller.state.airFocus).toBe('lockH')
      act('ha-primary')!.handler!() // toggle horizontal: fixed → swing
      act('ha-airflow-adjust-down')!.handler!()
      expect(controller.state.airFocus).toBe('pad')

      act('ha-airflow-adjust-left')!.handler!() // horizontal at 1 → spills to the vertical lock
      expect(controller.state.airFocus).toBe('lockV')
      act('ha-primary')!.handler!() // toggle vertical: fixed → swing
      act('ha-airflow-adjust-right')!.handler!()
      expect(controller.state.airFocus).toBe('pad')
      expect(controller.state.climateEdit).toBe('airflow') // Enter on a lock keeps it open

      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({
          data: { entity_id: 'select.ac_horizontal_airflow', option: 'swing' },
        }),
        expect.objectContaining({
          data: { entity_id: 'select.ac_vertical_airflow', option: 'swing' },
        }),
      ])
    })

    it('↓ from the pad reaches the swing range; ←/→ move, Enter picks, ↑ returns', async () => {
      const entity = acWithExtras({ v: 'swing', h: 'swing' })
      entity.extras!.push(
        x('select.ac_horizontal_swing_range', 'all', { options: ['all', 'left', 'right'] })
      )
      const calls = setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      act('ha-airflow-adjust-down')!.handler!() // vertical swings → straight to the range
      expect(controller.state.airFocus).toBe('range')
      expect(controller.state.airRangeIndex).toBe(0)
      act('ha-airflow-adjust-right')!.handler!()
      act('ha-airflow-adjust-right')!.handler!()
      act('ha-airflow-adjust-right')!.handler!() // clamps at "right"
      expect(controller.state.airRangeIndex).toBe(2)
      act('ha-primary')!.handler!()
      act('ha-airflow-adjust-up')!.handler!()
      expect(controller.state.airFocus).toBe('pad')
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({
          data: { entity_id: 'select.ac_horizontal_swing_range', option: 'right' },
        }),
      ])
    })

    it('A cycles the horizontal swing range while it swings', async () => {
      const entity = acWithExtras({ h: 'swing' })
      entity.extras!.push(
        x('select.ac_horizontal_swing_range', 'all', { options: ['all', 'left', 'right'] })
      )
      const calls = setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      act('ha-air-range')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({
          data: { entity_id: 'select.ac_horizontal_swing_range', option: 'left' },
        }),
      ])
    })

    it('"More" toggles open; switches toggle, selects cycle, buttons press', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      expect(controller.state.showMore).toBe(true)

      controller.enterDetail('climate.ac', 'more:auto_dry')
      act('ha-primary')!.handler!()
      controller.enterDetail('climate.ac', 'more:motion_wind_direction')
      act('ha-primary')!.handler!()
      controller.enterDetail('climate.ac', 'more:filter_reset')
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({ domain: 'switch', service: 'turn_on' }),
        expect.objectContaining({
          data: { entity_id: 'select.ac_motion_wind_direction', option: 'direct' },
        }),
        expect.objectContaining({ domain: 'button', service: 'press' }),
      ])
    })

    it('Enter on the filter Reset link presses the reset button', async () => {
      const entity = acWithExtras()
      entity.extras!.push(x('sensor.ac_filter_status', 'wash'))
      const calls = setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      const ids = () =>
        controller
          .climateControlRows(controller.state.entities[0])
          .flat()
          .map((c) => c.id)
      expect(ids()).toContain('filter-reset')
      expect(ids()).not.toContain('more:filter_reset')

      controller.enterDetail('climate.ac', 'filter-reset')
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({
          domain: 'button',
          service: 'press',
          data: { entity_id: 'button.ac_filter_reset' },
        }),
      ])
    })

    it('numbers edit with arrows by their step and send once', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      controller.enterDetail('climate.ac', 'more:room_size')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('number')
      act('ha-number-adjust-right')!.handler!()
      act('ha-number-adjust-right')!.handler!()
      expect(extra('number.ac_room_size').state).toBe('17.5')
      act('ha-primary')!.handler!() // Enter: done, sends now
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({ data: { entity_id: 'number.ac_room_size', value: 17.5 } }),
      ])
    })
  })

  it('follows on-screen positions when the view provides a layout', async () => {
    mockInvoke((channel) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'climate.ac',
            domain: 'climate',
            name: 'AC',
            state: 'cool',
            attributes: { hvac_modes: ['off', 'cool'], preset_modes: ['none', 'sleep', 'quiet'] },
          }),
          makeEntity({ entityId: 'light.x', name: 'X' }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      throw new Error(`Unexpected channel: ${channel}`)
    })
    const r = (left: number, top: number, w = 40, h = 24) => ({
      left,
      top,
      right: left + w,
      bottom: top + h,
    })
    controller.setLayoutProvider({
      controls: () => [
        { id: 'temp', rect: r(0, 60, 100, 100) },
        { id: 'power', rect: r(400, 0) },
        { id: 'hvac:cool', rect: r(150, 50) },
        { id: 'preset:sleep', rect: r(150, 100) },
      ],
      tiles: () => [
        { id: '0', rect: r(0, 0, 600, 200) },
        { id: '1', rect: r(0, 210, 190, 90) },
      ],
    })
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(2))

    // Grid: down from the AC card to the tile below, up again, then up into the omnibar.
    controller.setSelectedIndex(0)
    findAction(controller.getKeyActions(), 'ha-navigate-down')!.handler!()
    expect(controller.state.selectedIndex).toBe(1)
    findAction(controller.getKeyActions(), 'ha-navigate-up')!.handler!()
    expect(controller.state.selectedIndex).toBe(0)
    findAction(controller.getKeyActions(), 'ha-navigate-up')!.handler!()
    expect(controller.state.selectedIndex).toBe(-1)

    // Card: → from the gauge lands on the control closest to its middle (preset).
    controller.enterDetail('climate.ac', 'temp')
    controller.moveClimateFocus('right')
    const rows = controller.climateControlRows()
    const focusId = () =>
      rows[controller.state.climateFocusRow]![controller.state.climateFocusCol]!.id
    expect(focusId()).toBe('preset:sleep')
    controller.moveClimateFocus('up')
    expect(focusId()).toBe('hvac:cool')
    // Reversing returns to where we came from.
    controller.moveClimateFocus('down')
    expect(focusId()).toBe('preset:sleep')
  })

  it('arrow navigation treats full-width AC cards as their own rows', async () => {
    mockInvoke((channel) => {
      if (channel === 'list') {
        return [
          makeEntity({ entityId: 'climate.a', domain: 'climate', name: 'A', state: 'off' }),
          makeEntity({ entityId: 'climate.b', domain: 'climate', name: 'B', state: 'off' }),
          makeEntity({ entityId: 'light.x', name: 'X' }),
          makeEntity({ entityId: 'light.y', name: 'Y' }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      throw new Error(`Unexpected channel: ${channel}`)
    })
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(4))
    controller.setGridCols(3)
    controller.setSelectedIndex(0)
    findAction(controller.getKeyActions(), 'ha-navigate-down')!.handler!()
    expect(controller.state.selectedIndex).toBe(1)
    findAction(controller.getKeyActions(), 'ha-navigate-down')!.handler!()
    expect(controller.state.selectedIndex).toBe(2)
    controller.setSelectedIndex(3)
    findAction(controller.getKeyActions(), 'ha-navigate-up')!.handler!()
    expect(controller.state.selectedIndex).toBe(1)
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
