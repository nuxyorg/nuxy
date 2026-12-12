import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(),
      on: vi.fn(() => () => {}),
    },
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
      // Layout / live-transport channels: older mocks still pass without listing them.
      if (channel === 'getLayout') return { success: true, data: { version: 2, items: {} } }
      if (channel === 'setLayout')
        return { success: true, data: payload ?? { version: 2, items: {} } }
      if (channel === 'watch' || channel === 'unwatch') return { success: true, data: undefined }
      if (channel === 'resync') {
        try {
          return { success: true, data: await impl('list', payload) }
        } catch (listErr) {
          return { success: false, error: (listErr as Error).message }
        }
      }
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
    mockInvoke((channel, payload) => {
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
      if (channel === 'getLayout') return { version: 2, items: {} }
      if (channel === 'setLayout') return payload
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

  describe('layout edit', () => {
    it('Ctrl+E toggles layout edit and Esc exits', async () => {
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(3))
      const edit = findAction(controller.getKeyActions(), 'ha-layout-edit')
      expect(edit?.modifiers).toEqual(['ctrl'])
      edit!.handler!()
      expect(controller.state.layoutEdit).toBe(true)
      expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith('hide')
      findAction(controller.getKeyActions(), 'ha-layout-exit')!.handler!()
      expect(controller.state.layoutEdit).toBe(false)
      expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith('show')
    })

    it('removes a card from the board in edit mode and keeps it available', async () => {
      controller.connect()
      await vi.waitFor(() => expect(Object.keys(controller.state.layout.items).length).toBe(3))
      controller.setSelectedIndex(
        controller.filteredEntities.findIndex((e) => e.entityId === 'light.kitchen')
      )
      findAction(controller.getKeyActions(), 'ha-layout-edit')!.handler!()
      findAction(controller.getKeyActions(), 'ha-layout-remove')!.handler!()
      expect(controller.state.layout.items['light.kitchen']).toBeUndefined()
      expect(controller.state.layout.skipped).toContain('light.kitchen')
      expect(controller.filteredEntities.map((e) => e.entityId)).not.toContain('light.kitchen')
      findAction(controller.getKeyActions(), 'ha-layout-undo')!.handler!()
      expect(controller.state.layout.items['light.kitchen']).toBeTruthy()
      findAction(controller.getKeyActions(), 'ha-layout-redo')!.handler!()
      expect(controller.state.layout.items['light.kitchen']).toBeUndefined()
      expect(controller.state.layout.skipped).toContain('light.kitchen')
      findAction(controller.getKeyActions(), 'ha-layout-exit')!.handler!()
    })

    it('filters the add picker by the live query', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') {
          return [
            makeEntity(),
            makeEntity({ entityId: 'light.spare', domain: 'light', name: 'Spare Lamp' }),
            makeEntity({ entityId: 'switch.plug', domain: 'switch', name: 'Desk Plug' }),
          ]
        }
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return {
            version: 2,
            items: { 'light.kitchen': { col: 1, row: 1, size: '1x1' } },
            skipped: ['light.spare', 'switch.plug'],
          }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(3))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.focusEditCell(2, 1)
      findAction(c.getKeyActions(), 'ha-layout-add')!.handler!()
      expect(c.addPickerEntities.map((e) => e.entityId)).toEqual(['light.spare', 'switch.plug'])
      c.setQuery('plug')
      expect(c.addPickerEntities.map((e) => e.entityId)).toEqual(['switch.plug'])
      c.disconnect()
    })

    it('adds every available entity from a domain into free cells', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') {
          return [
            makeEntity(),
            makeEntity({ entityId: 'light.spare', domain: 'light', name: 'Spare' }),
            makeEntity({ entityId: 'light.hall', domain: 'light', name: 'Hall' }),
            makeEntity({ entityId: 'switch.plug', domain: 'switch', name: 'Plug' }),
          ]
        }
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return {
            version: 2,
            items: { 'light.kitchen': { col: 1, row: 1, size: '1x1' } },
            skipped: ['light.spare', 'light.hall', 'switch.plug'],
          }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(4))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.focusEditCell(2, 1)
      findAction(c.getKeyActions(), 'ha-layout-add')!.handler!()
      c.addAllFromGroup({ kind: 'domain', value: 'light' })
      expect(c.state.layout.items['light.spare']).toBeTruthy()
      expect(c.state.layout.items['light.hall']).toBeTruthy()
      expect(c.state.layout.items['switch.plug']).toBeUndefined()
      expect(c.state.addPicker).toBe(false)
      c.disconnect()
    })

    it('adds an available entity onto a focused empty cell', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') {
          return [
            makeEntity(),
            makeEntity({ entityId: 'light.spare', domain: 'light', name: 'Spare' }),
          ]
        }
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return {
            version: 2,
            items: { 'light.kitchen': { col: 1, row: 1, size: '1x1' } },
            skipped: ['light.spare'],
          }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(2))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.focusEditCell(2, 1)
      findAction(c.getKeyActions(), 'ha-layout-add')!.handler!()
      expect(c.state.addPicker).toBe(true)
      findAction(c.getKeyActions(), 'ha-layout-add-confirm')!.handler!()
      expect(c.state.layout.items['light.spare']).toMatchObject({ col: 2, row: 1 })
      expect(c.filteredEntities.map((e) => e.entityId)).toContain('light.spare')
      c.disconnect()
    })

    it('arrows from a card onto an empty neighbour (shows +) and back onto the card', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [makeEntity()]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return { version: 2, items: { 'light.kitchen': { col: 1, row: 1, size: '1x1' } } }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(1))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.setSelectedIndex(0)
      expect(c.state.editCell).toBeNull()
      findAction(c.getKeyActions(), 'ha-navigate-right')!.handler!()
      expect(c.state.editCell).toEqual({ col: 2, row: 1 })
      // Selection kept for Shift+move; + cell owns the visible focus.
      expect(c.state.selectedIndex).toBe(0)
      findAction(c.getKeyActions(), 'ha-navigate-left')!.handler!()
      expect(c.state.editCell).toBeNull()
      expect(c.filteredEntities[c.state.selectedIndex]?.entityId).toBe('light.kitchen')
      c.disconnect()
    })

    it('Shift+move still works after focusing an empty + cell', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [makeEntity()]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return { version: 2, items: { 'light.kitchen': { col: 2, row: 2, size: '1x1' } } }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(1))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.setSelectedIndex(0)
      c.focusEditCell(3, 2)
      expect(c.state.editCell).toEqual({ col: 3, row: 2 })
      expect(c.state.selectedIndex).toBe(0)
      findAction(c.getKeyActions(), 'ha-layout-move-left')!.handler!()
      expect(c.state.layout.items['light.kitchen']).toMatchObject({ col: 1, row: 2 })
      expect(c.state.editCell).toBeNull()
      c.disconnect()
    })

    it('cycles size past a fitting skip and warns instead of hard-blocking', async () => {
      const toast = vi.fn()
      ;(window as { UI?: { toast?: typeof toast } }).UI = { toast }
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [makeEntity()]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          // Last column: 2×1 cannot fit, 1×2 can.
          return { version: 2, items: { 'light.kitchen': { col: 5, row: 1, size: '1x1' } } }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(1))
      c.setGridCols(5)
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.setSelectedIndex(0)
      findAction(c.getKeyActions(), 'ha-layout-cycle-size')!.handler!()
      expect(c.state.layout.items['light.kitchen']?.size).toBe('1x2')
      expect(toast).toHaveBeenCalledWith(
        expect.stringMatching(/2×1|2x1/i),
        expect.objectContaining({ type: 'warning' })
      )
      c.disconnect()
    })

    it('adds onto a free cell next to an AC without "does not fit"', async () => {
      mockInvoke((channel, payload) => {
        if (channel === 'list') {
          return [
            makeEntity({
              entityId: 'climate.ac',
              domain: 'climate',
              name: 'AC',
              state: 'heat',
              attributes: {},
            }),
            makeEntity({ entityId: 'light.spare', domain: 'light', name: 'Spare' }),
          ]
        }
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return {
            version: 2,
            items: { 'climate.ac': { col: 1, row: 1, size: '3x3' } },
            skipped: ['light.spare'],
          }
        }
        if (channel === 'setLayout') return payload
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(2))
      c.setGridCols(5)
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.focusEditCell(4, 1)
      findAction(c.getKeyActions(), 'ha-layout-add')!.handler!()
      expect(c.state.addPicker).toBe(true)
      findAction(c.getKeyActions(), 'ha-layout-add-confirm')!.handler!()
      expect(c.state.layout.items['light.spare']).toMatchObject({ col: 4, row: 1 })
      c.disconnect()
    })

    it('Shift+arrows move the selected tile and persist layout', async () => {
      const writes: unknown[] = []
      mockInvoke((channel, payload) => {
        if (channel === 'list') {
          return [
            makeEntity(),
            makeEntity({
              entityId: 'climate.ac',
              domain: 'climate',
              name: 'AC',
              state: 'cool',
              attributes: { temperature: 22 },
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
        if (channel === 'getLayout') return { version: 2, items: {} }
        if (channel === 'setLayout') {
          writes.push(payload)
          return payload
        }
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(3))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      const kitchen = c.filteredEntities.findIndex((e) => e.entityId === 'light.kitchen')
      c.setSelectedIndex(kitchen)
      const before = c.state.layout.items['light.kitchen']!
      findAction(c.getKeyActions(), 'ha-layout-move-down')!.handler!()
      expect(c.state.layout.items['light.kitchen']).toMatchObject({
        col: before.col,
        row: before.row + 1,
        ...(before.hidden ? { hidden: true } : {}),
      })
      expect(c.filteredEntities[c.state.selectedIndex]?.entityId).toBe('light.kitchen')
      await vi.advanceTimersByTimeAsync(400)
      expect(writes.length).toBeGreaterThan(0)
      c.disconnect()
    })

    it('S cycles size and M cycles mode in edit mode', async () => {
      const writes: unknown[] = []
      mockInvoke((channel, payload) => {
        if (channel === 'list') return [makeEntity()]
        if (channel === 'getRefreshSeconds') return 0
        if (channel === 'getLayout') {
          return {
            version: 2,
            items: { 'light.kitchen': { col: 1, row: 1, size: '1x1', mode: 'switch' } },
          }
        }
        if (channel === 'setLayout') {
          writes.push(payload)
          return payload
        }
        throw new Error(`Unexpected channel: ${channel}`)
      })
      const c = new HomeAssistantController(() => {})
      c.connect()
      await vi.waitFor(() => expect(c.state.entities).toHaveLength(1))
      findAction(c.getKeyActions(), 'ha-layout-edit')!.handler!()
      c.setSelectedIndex(0)
      findAction(c.getKeyActions(), 'ha-layout-cycle-size')!.handler!()
      expect(c.state.layout.items['light.kitchen']?.size).toBe('2x1')
      findAction(c.getKeyActions(), 'ha-layout-cycle-mode')!.handler!()
      expect(c.state.layout.items['light.kitchen']?.mode).toBe('both')
      c.disconnect()
    })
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
      if (channel === 'list' || channel === 'resync') {
        return { success: false, error: 'Home Assistant access token is not configured' }
      }
      if (channel === 'watch' || channel === 'unwatch') return { success: true, data: undefined }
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

    it('AI wind is one fan-row button (after air-flow), not a row of cards', async () => {
      setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      const rows = controller.climateControlRows(controller.state.entities[0])
      const fanRow = rows.find((r) => r.some((c) => c.id === 'air'))!
      expect(fanRow.map((c) => c.id).slice(-2)).toEqual(['air', 'wind'])
      expect(rows.flat().filter((c) => c.id.startsWith('wind:'))).toEqual([])
    })

    it('AI wind popover: only modes available now; arrows move, Enter picks and closes', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'wind')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('wind')
      // off, surround, down (longReach not offered now); starts on the current one (off)
      expect(controller.windOptions()).toEqual(['off', 'surround', 'down'])
      expect(controller.state.windIndex).toBe(0)
      act('ha-wind-adjust-down')!.handler!()
      act('ha-wind-adjust-down')!.handler!()
      act('ha-wind-adjust-down')!.handler!() // clamps at the last option
      expect(controller.state.windIndex).toBe(2)
      expect(calls).toEqual([])
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.climateEdit).toBeNull()
      expect(calls).toEqual([
        expect.objectContaining({
          data: { entity_id: 'select.ac_ai_motion_wind', option: 'down' },
        }),
      ])
    })

    it('Esc closes the AI wind popover without sending', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'wind')
      act('ha-primary')!.handler!()
      act('ha-wind-adjust-down')!.handler!()
      act('ha-edit-done')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.climateEdit).toBeNull()
      expect(calls).toEqual([])
    })

    describe('horizontal swing width (Shift+←/→) and moving the 3-wide group (←/→)', () => {
      const withRange = (overrides: Partial<Record<string, string>>, range: string) => {
        const e = acWithExtras(overrides)
        e.extras!.push(
          x('select.ac_horizontal_swing_range', range, { options: ['all', 'left', 'right'] })
        )
        return e
      }
      const open = async (entity: HaEntity): Promise<unknown[]> => {
        const calls = setup(entity)
        controller.connect()
        await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
        controller.enterDetail('climate.ac', 'air')
        act('ha-primary')!.handler!()
        expect(controller.state.climateEdit).toBe('airflow')
        return calls
      }
      const options = (calls: unknown[]) =>
        calls.map((c) => {
          const d = (c as { data: { entity_id: string; option?: string } }).data
          return `${d.entity_id.replace('select.ac_', '')}=${d.option}`
        })

      it('Shift+→ widens: one column → the 3-wide side it sits in → all five', async () => {
        // fixed on column 5 (right side)
        const calls = await open(withRange({ h: 'fixed', hp: '5' }, 'all'))
        act('ha-air-width-pos')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_airflow=swing', 'horizontal_swing_range=right'])
        act('ha-air-width-pos')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls).at(-1)).toBe('horizontal_swing_range=all')
        const before = calls.length
        act('ha-air-width-pos')!.handler!() // already the widest
        await vi.advanceTimersByTimeAsync(0)
        expect(calls).toHaveLength(before)
      })

      it('Shift+← narrows: all five → the 3-wide side of the last column → its middle column', async () => {
        const calls = await open(withRange({ h: 'swing', hp: '1' }, 'all'))
        act('ha-air-width-neg')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_swing_range=left'])
        act('ha-air-width-neg')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        // locks onto the middle of the left side (column 2)
        expect(options(calls).slice(1)).toEqual([
          'horizontal_airflow=fixed',
          'horizontal_position=2',
        ])
      })

      it('←/→ move the 3-wide group between the left and right side', async () => {
        const calls = await open(withRange({ h: 'swing' }, 'left'))
        act('ha-airflow-adjust-right')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_swing_range=right'])
        act('ha-airflow-adjust-left')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls).at(-1)).toBe('horizontal_swing_range=left')
        // Already on the left: ← stays put (there are no lock buttons to spill onto).
        const before = calls.length
        act('ha-airflow-adjust-left')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(controller.state.airFocus).toBe('pad')
        expect(calls).toHaveLength(before)
      })

      it('Shift+← from a 3-wide side locks onto its middle column (the white cursor)', async () => {
        const calls = await open(withRange({ h: 'swing', hp: '5' }, 'left'))
        act('ha-air-width-neg')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_airflow=fixed', 'horizontal_position=2'])
      })

      it('the right side narrows onto its middle column too', async () => {
        const calls = await open(withRange({ h: 'swing', hp: '1' }, 'right'))
        act('ha-air-width-neg')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_airflow=fixed', 'horizontal_position=4'])
      })

      it('Shift+↑ / Shift+↓ lock and unlock the vertical axis', async () => {
        const calls = await open(acWithExtras({ v: 'fixed' }))
        act('ha-air-vlock-pos')!.handler!() // Shift+↓
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['vertical_airflow=swing'])
        act('ha-air-vlock-neg')!.handler!() // Shift+↑
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls).at(-1)).toBe('vertical_airflow=fixed')
      })

      it('without a swing-range entity, Shift+→/← toggle between fixed and full swing', async () => {
        const calls = await open(acWithExtras({ h: 'fixed' }))
        act('ha-air-width-pos')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls)).toEqual(['horizontal_airflow=swing'])
        act('ha-air-width-neg')!.handler!()
        await vi.advanceTimersByTimeAsync(0)
        expect(options(calls).at(-1)).toBe('horizontal_airflow=fixed')
      })
    })

    it('arrows stop at the pad edges (no lock buttons); Enter closes the popover', async () => {
      const calls = setup(acWithExtras({ vp: '1', hp: '1' }))
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'air')
      act('ha-primary')!.handler!()
      act('ha-airflow-adjust-up')!.handler!()
      act('ha-airflow-adjust-left')!.handler!()
      expect(controller.state.airFocus).toBe('pad')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBeNull()
      await vi.advanceTimersByTimeAsync(700)
      expect(calls).toEqual([])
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

    it('"More" opens a section panel; extras still activate from the panel', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      expect(controller.sectionView?.section).toBe('more')
      expect(controller.sectionView?.focusReturnId).toBe('more')

      const entity = controller.state.entities[0]!
      await controller.activateExtra(entity, 'switch.ac_auto_dry', 'more:auto_dry')
      await controller.activateExtra(
        entity,
        'select.ac_motion_wind_direction',
        'more:motion_wind_direction'
      )
      await controller.activateExtra(entity, 'button.ac_filter_reset', 'more:filter_reset')
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toEqual([
        expect.objectContaining({ domain: 'switch', service: 'turn_on' }),
        expect.objectContaining({
          data: { entity_id: 'select.ac_motion_wind_direction', option: 'direct' },
        }),
        expect.objectContaining({ domain: 'button', service: 'press' }),
      ])
    })

    it('Esc pops the More section and restores focus to the More button', async () => {
      setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      expect(controller.sectionView?.section).toBe('more')
      act('ha-section-back')!.handler!()
      expect(controller.sectionView).toBeNull()
      expect(controller.state.detailEntityId).toBe('climate.ac')
      const focused =
        controller.climateControlRows()[controller.state.climateFocusRow]?.[
          controller.state.climateFocusCol
        ]
      expect(focused?.id).toBe('more')
    })

    it('omnibar typing pops section panels back to the grid', async () => {
      setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      expect(controller.sectionView?.section).toBe('more')
      controller.setQuery('ac')
      expect(controller.sectionView).toBeNull()
      expect(controller.state.detailEntityId).toBeNull()
      expect(controller.state.views).toEqual([{ kind: 'grid' }])
    })

    it('problem badge (on) sits right under the gauge; Enter presses Reset', async () => {
      const entity = acWithExtras()
      entity.extras!.push(x('sensor.ac_filter_status', 'wash'))
      entity.problems = [
        {
          id: 'filter',
          severity: 'warning',
          titleKey: 'problems.filter.title',
          detailKey: 'problems.filter.detail',
          entityId: entity.entityId,
          value: 'wash',
          action: { kind: 'resetFilter', entityId: 'button.ac_filter_reset' },
        },
      ]
      const calls = setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      const rows = controller.climateControlRows(controller.state.entities[0])
      const ids = rows.flat().map((c) => c.id)
      // On: its own row straight after the temperature (the gauge's bottom gap).
      const tempRow = rows.findIndex((r) => r.some((c) => c.id === 'temp'))
      expect(rows[tempRow + 1]!.map((c) => c.id)).toEqual(['problems'])
      expect(rows[0]!.map((c) => c.id)).not.toContain('problems')
      expect(ids).not.toContain('filter-reset')
      expect(ids).not.toContain('more:filter_reset')

      controller.enterDetail('climate.ac', 'problems')
      act('ha-primary')!.handler!()
      expect(controller.state.climateEdit).toBe('problems')
      expect(controller.state.problemsEntityId).toBe('climate.ac')
      expect(calls).toEqual([])
      act('ha-primary')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.climateEdit).toBeNull()
      expect(calls).toEqual([
        expect.objectContaining({
          domain: 'button',
          service: 'press',
          data: { entity_id: 'button.ac_filter_reset' },
        }),
      ])
    })

    it('Esc closes the problems popover without resetting', async () => {
      const entity = acWithExtras()
      entity.extras!.push(x('sensor.ac_filter_status', 'wash'))
      entity.problems = [
        {
          id: 'filter',
          severity: 'warning',
          titleKey: 'problems.filter.title',
          detailKey: 'problems.filter.detail',
          entityId: entity.entityId,
          value: 'wash',
          action: { kind: 'resetFilter', entityId: 'button.ac_filter_reset' },
        },
      ]
      const calls = setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'problems')
      act('ha-primary')!.handler!()
      act('ha-edit-done')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.climateEdit).toBeNull()
      expect(controller.state.problemsEntityId).toBeNull()
      expect(calls).toEqual([])
    })

    it('W opens the problems popover on an entity with warnings', async () => {
      const entity = acWithExtras()
      entity.extras!.push(x('sensor.ac_filter_status', 'wash'))
      entity.problems = [
        {
          id: 'filter',
          severity: 'warning',
          titleKey: 'problems.filter.title',
          detailKey: 'problems.filter.detail',
          entityId: entity.entityId,
          value: 'wash',
          action: { kind: 'resetFilter', entityId: 'button.ac_filter_reset' },
        },
      ]
      setup(entity)
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac')
      expect(act('ha-open-problems')).toMatchObject({ key: 'w', hint: 'W' })
      act('ha-open-problems')!.handler!()
      expect(controller.state.climateEdit).toBe('problems')
      expect(controller.state.problemsEntityId).toBe('climate.ac')
      // While open, W is inactive (Esc / A handle close / ack).
      expect(act('ha-open-problems')?.activeOn?.()).toBe(false)
    })

    it('numbers edit with arrows by their step and send once', async () => {
      const calls = setup(acWithExtras())
      controller.connect()
      await vi.waitFor(() => expect(controller.state.entities).toHaveLength(1))
      controller.enterDetail('climate.ac', 'more')
      act('ha-primary')!.handler!()
      expect(controller.sectionView?.section).toBe('more')
      await controller.activateExtra(
        controller.state.entities[0]!,
        'number.ac_room_size',
        'more:room_size'
      )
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

  it('arrow navigation follows free-grid placement (AC 3×3 footprints)', async () => {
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
      if (channel === 'getLayout') return { version: 2, items: {} }
      throw new Error(`Unexpected channel: ${channel}`)
    })
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities).toHaveLength(4))
    controller.setGridCols(5)
    // Stable list order (no layout sort — keeps card DOM alive while editing).
    expect(controller.filteredEntities.map((e) => e.entityId)).toEqual([
      'climate.a',
      'climate.b',
      'light.x',
      'light.y',
    ])
    expect(controller.state.layout.items['climate.a']).toMatchObject({ col: 1, row: 1 })
    expect(controller.state.layout.items['light.x']).toMatchObject({ col: 4, row: 1 })
    controller.setSelectedIndex(0)
    findAction(controller.getKeyActions(), 'ha-navigate-right')!.handler!()
    expect(controller.state.selectedIndex).toBe(1)
    expect(controller.filteredEntities[1]!.entityId).toBe('climate.b')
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
    expect(controller.sectionView).toBeNull()

    const toggle = findAction(controller.getKeyActions(), 'ha-toggle-sensors')
    expect(toggle?.showInMenu).toBe(true)
    expect(toggle?.label).toMatch(/show sensors/i)
    toggle!.handler!()
    expect(controller.sectionView?.section).toBe('readings')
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

  it('blocks toggle actions while disconnected and toasts once', async () => {
    const toast = vi.fn()
    ;(window as { UI?: { toast?: typeof toast } }).UI = { toast }
    mockInvoke((channel) => {
      if (channel === 'list' || channel === 'resync') return [makeEntity()]
      if (channel === 'watch' || channel === 'unwatch') return undefined
      if (channel === 'callService') throw new Error('should not call')
      throw new Error(`Unexpected channel: ${channel}`)
    })
    controller.connect()
    await vi.waitFor(() => expect(controller.state.entities.length).toBeGreaterThan(0))
    // Simulate a lost link past the grace window.
    const { applyTransport, DISCONNECT_GRACE_MS } = await import('../utils/connection-status.ts')
    const lost = applyTransport(controller.state.link, 'idle', Date.now())
    controller.store.setState({
      link: { ...lost, disconnectedSince: Date.now() - DISCONNECT_GRACE_MS - 1 },
    })
    expect(controller.actionsBlocked).toBe(true)
    await controller.runAction(controller.state.entities[0]!, 'toggle')
    expect(toast).toHaveBeenCalledWith('Home Assistant is offline', { type: 'error' })
    toast.mockClear()
    await controller.runAction(controller.state.entities[0]!, 'toggle')
    expect(toast).not.toHaveBeenCalled()
  })

  it('switches history range and compare from the detail section', async () => {
    const historyCalls: unknown[] = []
    mockInvoke((channel, payload) => {
      if (channel === 'list') {
        return [
          makeEntity({
            entityId: 'sensor.temp',
            domain: 'sensor',
            name: 'Temp',
            state: '22',
            unit: '°C',
            attributes: { state_class: 'measurement', unit_of_measurement: '°C' },
          }),
        ]
      }
      if (channel === 'getRefreshSeconds') return 0
      if (channel === 'getLayout') return { version: 2, items: {} }
      if (channel === 'setLayout') return payload
      if (channel === 'getHistory') {
        historyCalls.push(payload)
        const series = {
          'sensor.temp': [
            { t: 1, v: 20 },
            { t: 2, v: 22 },
          ],
        }
        return {
          series,
          ...((payload as { compare?: boolean })?.compare
            ? {
                compare: {
                  'sensor.temp': [
                    { t: 1, v: 18 },
                    { t: 2, v: 19 },
                  ],
                },
              }
            : {}),
        }
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })
    const c = new HomeAssistantController(() => {})
    c.connect()
    await vi.waitFor(() => expect(c.state.entities).toHaveLength(1))
    await vi.waitFor(() => expect(c.state.history['sensor.temp']?.length).toBe(2))
    c.setSelectedIndex(0)
    c.openHistory('sensor.temp')
    findAction(c.getKeyActions(), 'ha-history-range-7d')!.handler!()
    await vi.waitFor(() =>
      expect(historyCalls.some((p) => (p as { range?: string }).range === '7d')).toBe(true)
    )
    expect(c.state.historyRange).toBe('7d')
    findAction(c.getKeyActions(), 'ha-history-compare')!.handler!()
    await vi.waitFor(() => expect(c.state.historyCompareOn).toBe(true))
    await vi.waitFor(() => expect(c.state.historyCompare['sensor.temp']?.length).toBe(2))
    c.disconnect()
  })

  it('watches the backend and applies live entity broadcasts', async () => {
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const watched: string[] = []
    mockInvoke((channel) => {
      if (channel === 'watch') {
        watched.push('watch')
        return undefined
      }
      if (channel === 'unwatch') {
        watched.push('unwatch')
        return undefined
      }
      if (channel === 'list' || channel === 'resync') return [makeEntity()]
      if (channel === 'callService') return undefined
      throw new Error(`Unexpected channel: ${channel}`)
    })

    controller.connect()
    await vi.waitFor(() => expect(watched).toContain('watch'))
    expect(window.core!.ipc!.on).toHaveBeenCalledWith(
      'com.nuxy.home-assistant',
      'entities',
      expect.any(Function),
      { subscriberExtId: 'com.nuxy.home-assistant' }
    )
    const handler = (window.core!.ipc!.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[1] === 'entities'
    )![2] as (data: unknown) => void
    handler({
      entities: [makeEntity({ entityId: 'light.live', name: 'Live', state: 'off' })],
    })
    expect(controller.state.entities).toEqual([
      expect.objectContaining({ entityId: 'light.live', state: 'off' }),
    ])
    controller.disconnect()
    await vi.waitFor(() => expect(watched).toContain('unwatch'))
    expect(ipcInvoke).toHaveBeenCalled()
  })
})
