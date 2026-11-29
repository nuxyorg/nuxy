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
import { AgentUsageController } from '../controller.ts'
import type { UsageResult } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

const RESULT: UsageResult = {
  checkedAt: 1,
  agents: [
    {
      id: 'claude',
      plan: 'pro',
      windows: [],
      today: null,
      history: [],
      models: null,
      limitsAt: null,
      error: null,
    },
    {
      id: 'codex',
      plan: 'plus',
      windows: [],
      today: null,
      history: [],
      models: null,
      limitsAt: null,
      error: null,
    },
  ],
}

let calls: Array<{ channel: string; payload: unknown }>
let fail = false

function action(c: AgentUsageController, id: string): ShellAction | undefined {
  return flattenShellActions(c.getKeyActions()).find((a) => a.id === id)
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('AgentUsageController', () => {
  let controller: AgentUsageController

  beforeEach(async () => {
    calls = []
    fail = false
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (fail) return { success: false, error: 'boom' }
      return { success: true, data: RESULT }
    })
    controller = new AgentUsageController(() => {})
    controller.connect()
    await flush()
  })

  afterEach(() => {
    controller.disconnect()
    vi.useRealTimers()
  })

  it('loads usage on connect', () => {
    expect(calls).toContainEqual({ channel: 'usage', payload: { force: false } })
    expect(controller.state.result).toEqual(RESULT)
    expect(controller.state.loading).toBe(false)
    expect(controller.selectedAgent?.id).toBe('claude')
  })

  it('Ctrl+R refreshes without the cache', async () => {
    const refresh = action(controller, 'agent-usage-refresh')!
    expect(refresh.key).toBe('r')
    expect(refresh.modifiers).toEqual(['ctrl'])
    calls = []
    await refresh.handler!()
    expect(calls).toEqual([{ channel: 'usage', payload: { force: true } }])
  })

  it('moves the selection within the agent list; -1 is the omnibar', () => {
    expect(controller.state.selectedIndex).toBe(-1) // list focus rule: nothing selected
    expect(controller.selectedAgent?.id).not.toBe('codex') // the detail shows the first agent
    controller.setSelectedIndex((i) => i + 1)
    expect(controller.state.selectedIndex).toBe(0)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    controller.setSelectedIndex((i) => i + 1)
    expect(controller.selectedAgent?.id).toBe('codex')
    controller.setSelectedIndex((i) => i + 5)
    expect(controller.state.selectedIndex).toBe(1)
    controller.setSelectedIndex(-3)
    expect(controller.state.selectedIndex).toBe(-1)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  it('typing filters the agents by name and gives focus back to the omnibar', () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    controller.setSelectedIndex(1)
    controller.setQuery('codex')
    expect(controller.agents.map((a) => a.id)).toEqual(['codex'])
    expect(controller.state.selectedIndex).toBe(-1)
    expect(omni).toHaveBeenLastCalledWith('show')
    expect(controller.selectedAgent?.id).toBe('codex')
    controller.setQuery('CLAUDE')
    expect(controller.agents.map((a) => a.id)).toEqual(['claude'])
    controller.setQuery('zzz')
    expect(controller.agents).toEqual([])
    expect(controller.filteredOut).toBe(true)
    controller.setQuery('  ')
    expect(controller.agents.map((a) => a.id)).toEqual(['claude', 'codex'])
    expect(controller.filteredOut).toBe(false)
  })

  it('records which way the detail panel should slide', () => {
    expect(controller.state.slideDir).toBeNull()
    controller.setSelectedIndex(1)
    expect(controller.state.slideDir).toBe(1)
    controller.clearSlideDir()
    expect(controller.state.slideDir).toBeNull()
    controller.setSelectedIndex(0)
    expect(controller.state.slideDir).toBe(-1)
    controller.setSelectedIndex(0)
    expect(controller.state.slideDir).toBeNull()
  })

  it('→ moves focus into an overflowing detail panel; ↑↓ then scroll it, ← returns', () => {
    const el = { scrollHeight: 1000, clientHeight: 200, scrollTop: 0 } as unknown as HTMLElement
    controller.detailPanel.setEl(el)
    controller.setSelectedIndex(0)
    const focus = action(controller, 'agent-usage-focus-detail-arrow')!
    expect(focus.key).toBe('ArrowRight')
    expect(focus.activeOn!()).toBe(true)
    focus.handler!()
    expect(controller.state.detailFocused).toBe(true)
    expect(action(controller, 'agent-usage-navigate-pos')!.activeOn!()).toBe(false)
    expect(action(controller, 'agent-usage-scroll-pos')!.activeOn!()).toBe(true)
    action(controller, 'agent-usage-blur-detail')!.handler!()
    expect(controller.state.detailFocused).toBe(false)
    expect(action(controller, 'agent-usage-navigate-pos')!.activeOn!()).toBe(true)
    // Another agent: focus goes back to the list.
    focus.handler!()
    controller.setSelectedIndex(1)
    expect(controller.state.detailFocused).toBe(false)
  })

  it('does not offer the detail focus while the panel fits', () => {
    const el = { scrollHeight: 200, clientHeight: 200, scrollTop: 0 } as unknown as HTMLElement
    controller.detailPanel.setEl(el)
    expect(action(controller, 'agent-usage-focus-detail-arrow')!.activeOn!()).toBe(false)
  })

  it('keeps the last result and flags the error when a refresh fails', async () => {
    fail = true
    await controller.load(true)
    expect(controller.state.result).toEqual(RESULT)
    expect(controller.state.failed).toBe(true)
  })

  it('reloads every minute while open', async () => {
    controller.disconnect()
    vi.useFakeTimers()
    controller = new AgentUsageController(() => {})
    controller.connect()
    calls = []
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls.filter((c) => c.channel === 'usage')).toHaveLength(1)
    controller.disconnect()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(calls.filter((c) => c.channel === 'usage')).toHaveLength(1)
  })
})
