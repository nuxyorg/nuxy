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

import { flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { LyraController, formatTime } from '../controller.ts'
import { parseLyrics } from '../utils/lrc.ts'
import type { LyraState } from '../types.ts'

const NOW = 5_000_000
const LRC = '[00:01.00]Hello bright world\n[00:05.00]Second line\n[00:09.00]'

let server: LyraState
let calls: Array<{ channel: string; payload: any }>

function state(extra: Partial<LyraState> = {}): LyraState {
  return {
    track: {
      title: 'Song',
      artist: 'Band',
      source: 'lyra',
      playing: true,
      positionMs: 1500,
      capturedAt: NOW,
      durationMs: 12_000,
    },
    players: [
      { source: 'lyra', name: 'Lyra', playing: true },
      { source: 'spotify', name: 'Spotify', playing: false },
    ],
    selected: 'lyra',
    status: 'synced',
    source: 'player',
    lines: parseLyrics(LRC, 12_000).lines,
    plain: [],
    offsetMs: 0,
    island: true,
    now: NOW,
    ...extra,
  }
}

const all = (c: LyraController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: LyraController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('formatTime', () => {
  it('formats m:ss', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(65_400)).toBe('1:05')
    expect(formatTime(-1)).toBe('0:00')
  })
})

describe('LyraController', () => {
  let c: LyraController

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    server = state()
    calls = []
    ;(window.core!.ipc!.invoke as any) = vi.fn(
      async (_ext: string, channel: string, payload: any) => {
        calls.push({ channel, payload })
        if (channel === 'state') return { success: true, data: server }
        if (channel === 'control') return { success: true, data: true }
        if (channel === 'toggleIsland') return { success: true, data: !server.island }
        if (channel === 'selectPlayer') {
          if (payload?.source) return { success: true, data: payload.source }
          return { success: true, data: 'spotify' }
        }
        return { success: false, error: 'unknown' }
      }
    )
    c = new LyraController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads the state and follows the track position', async () => {
    expect(c.state.data?.track?.title).toBe('Song')
    expect(c.position).toBe(1500)
    expect(c.activeIndex).toBe(0)
    await vi.advanceTimersByTimeAsync(4000)
    expect(c.activeIndex).toBe(1)
  })

  it('fills words along the clock', () => {
    const [hello, bright] = c.state.data!.lines[0]!.words
    expect(c.fill(hello!)).toBeGreaterThan(0)
    expect(c.fill(bright!)).toBe(0)
    expect(c.fill({ text: 'x', start: 0, end: 0 })).toBe(1)
  })

  it('Enter toggles playback, Ctrl+arrows skip', async () => {
    action(c, 'lyra-toggle').handler!()
    action(c, 'lyra-next').handler!()
    action(c, 'lyra-previous').handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'control').map((x) => x.payload)).toEqual([
      { command: 'playPause' },
      { command: 'next' },
      { command: 'previous' },
    ])
  })

  it('transport actions are inactive without a track', async () => {
    server = state({ track: null, lines: [], status: 'idle' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(action(c, 'lyra-toggle').activeOn!()).toBe(false)
  })

  it('Ctrl+I toggles the island', async () => {
    action(c, 'lyra-island').handler!()
    await settle()
    expect(calls.some((x) => x.channel === 'toggleIsland')).toBe(true)
    expect(c.state.data?.island).toBe(false)
  })

  it('Ctrl+⇧+↑/↓ switch players; Ctrl+↑/↓ is volume for HA', async () => {
    action(c, 'lyra-player-next').handler!()
    action(c, 'lyra-player-previous').handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'selectPlayer').map((x) => x.payload)).toEqual([
      { step: 1 },
      { step: -1 },
    ])
    expect(action(c, 'lyra-volume-up').activeOn!()).toBe(false)
    server = state({
      selected: 'ha:media_player.tv',
      players: [
        { source: 'ha:media_player.tv', name: 'TV', playing: true, kind: 'ha' },
        { source: 'spotify', name: 'Spotify', playing: false },
      ],
      track: {
        title: 'Song',
        artist: 'Band',
        source: 'ha:media_player.tv',
        playing: true,
        positionMs: 1500,
        capturedAt: NOW,
        durationMs: 12_000,
      },
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(action(c, 'lyra-volume-up').activeOn!()).toBe(true)
    action(c, 'lyra-volume-up').handler!()
    await settle()
    expect(calls.some((x) => x.channel === 'volume' && x.payload?.delta === 0.05)).toBe(true)
  })

  it('Ctrl+P opens the player picker and Enter selects a source', async () => {
    action(c, 'lyra-picker').handler!()
    expect(c.state.playerPicker).toBe(true)
    action(c, 'lyra-picker-down').handler!()
    expect(c.state.playerPickerIndex).toBe(1)
    action(c, 'lyra-picker-confirm').handler!()
    await settle()
    expect(calls.some((x) => x.channel === 'selectPlayer' && x.payload?.source === 'spotify')).toBe(
      true
    )
    expect(c.state.playerPicker).toBe(false)
  })
})
