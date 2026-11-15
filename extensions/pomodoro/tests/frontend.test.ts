import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : {
              success: true,
              data: {
                state: {
                  phase: 'work',
                  status: 'idle',
                  endsAt: null,
                  remainingMs: 1_500_000,
                  durationMs: 1_500_000,
                  completed: 1,
                  task: '',
                  today: { date: '2026-11-15', completed: 1, focusMs: 1_500_000 },
                },
                durations: { work: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4 },
              },
            }
      ),
    },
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

import { resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'
import { NuxyToolPomodoroElement } from '../nuxy-tool-pomodoro.ts'

describe('pomodoro frontend', () => {
  it('manifest declares the nuxy-tool-pomodoro element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-pomodoro'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolPomodoroElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the timer', async () => {
    const el = new NuxyToolPomodoroElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
