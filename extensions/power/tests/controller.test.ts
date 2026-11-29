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
import { PowerController } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
let calls: Array<{ channel: string; payload: unknown }>
let failExecute = false

function enterActions(c: PowerController): ShellAction[] {
  return flattenShellActions(c.getKeyActions()).filter(
    (a) => a.key === 'Enter' && !a.modifiers?.length && (a.activeOn ? a.activeOn() : true)
  )
}

describe('PowerController', () => {
  let controller: PowerController

  beforeEach(() => {
    calls = []
    failExecute = false
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (failExecute) return { success: false, error: 'Access denied' }
      return { success: true, data: undefined }
    })
    ;(window as any).UI = { toast: vi.fn() }
    controller = new PowerController(() => {})
    controller.connect()
  })

  afterEach(() => {
    controller.disconnect()
  })

  it('lists all four actions, none selected while the omnibar has focus', () => {
    expect(controller.visibleActions).toEqual(['suspend', 'logout', 'restart', 'shutdown'])
    expect(controller.selectedAction).toBeNull()
    expect(enterActions(controller)).toEqual([]) // Enter never runs a command from the omnibar
  })

  it('filters by query; typing gives focus back to the omnibar', () => {
    controller.setSelectedIndex(3)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    controller.setQuery('restart')
    expect(controller.visibleActions).toEqual(['restart'])
    expect(controller.selectedAction).toBeNull()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  it('shows nothing for an unrelated query', () => {
    controller.setQuery('firefox')
    expect(controller.visibleActions).toEqual([])
    expect(controller.selectedAction).toBeNull()
    expect(enterActions(controller)).toEqual([])
  })

  it('navigates with arrow keys, clamped to the list', () => {
    const nav = flattenShellActions(controller.getKeyActions()).filter((a) =>
      ['ArrowUp', 'ArrowDown'].includes(a.key ?? '')
    )
    const down = nav.find((a) => a.key === 'ArrowDown')!
    const up = nav.find((a) => a.key === 'ArrowUp')!
    up.handler!()
    expect(controller.state.selectedIndex).toBe(-1)
    for (let i = 0; i < 10; i++) down.handler!()
    expect(controller.state.selectedIndex).toBe(3)
    for (let i = 0; i < 10; i++) up.handler!()
    expect(controller.state.selectedIndex).toBe(-1)
  })

  it('runs suspend on a plain Enter press', async () => {
    controller.setSelectedIndex(0) // ↓
    const [enter] = enterActions(controller)
    expect(enter.trigger ?? 'press').toBe('press')
    await enter.handler!()
    expect(calls).toContainEqual({ channel: 'power:execute', payload: { action: 'suspend' } })
  })

  it.each(['logout', 'restart', 'shutdown'] as const)('requires a hold to %s', async (action) => {
    controller.setQuery(action)
    controller.setSelectedIndex(0) // ↓
    const enters = enterActions(controller)
    expect(enters).toHaveLength(1)
    expect(enters[0].trigger).toBe('hold')
    expect(enters[0].label).not.toMatch(/hold/i)
    expect(enters[0].holdCancelToast).toBeUndefined()
    await enters[0].handler!()
    expect(calls).toContainEqual({ channel: 'power:execute', payload: { action } })
  })

  it('shows an error toast when the command fails', async () => {
    failExecute = true
    await controller.run('suspend')
    expect((window as any).UI.toast).toHaveBeenCalledWith(expect.any(String), { type: 'error' })
    expect(controller.state.running).toBeNull()
  })

  it('registers shell actions on connect and clears them on disconnect', () => {
    const register = window.core!.shell!.registerShellActions as ReturnType<typeof vi.fn>
    expect(register).toHaveBeenCalledWith(expect.any(Function))
    controller.disconnect()
    expect(register).toHaveBeenLastCalledWith(null)
  })
})
