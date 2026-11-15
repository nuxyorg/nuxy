import { describe, it, expect } from 'vitest'
import {
  DEFAULT_DURATIONS,
  complete,
  dayKey,
  initialState,
  pause,
  progress,
  remaining,
  reset,
  resume,
  rollDay,
  skip,
  start,
} from '../utils/timer.ts'

const MIN = 60_000
const NOW = new Date(2026, 10, 15, 10, 0).getTime()
const d = DEFAULT_DURATIONS

describe('pomodoro timer', () => {
  it('starts idle on a full focus session', () => {
    const s = initialState(d, NOW)
    expect(s).toMatchObject({
      phase: 'work',
      status: 'idle',
      endsAt: null,
      remainingMs: 25 * MIN,
      durationMs: 25 * MIN,
      completed: 0,
      task: '',
      today: { date: '2026-11-15', completed: 0, focusMs: 0 },
    })
  })

  it('start runs the session and keeps an optional task', () => {
    const s = start(initialState(d, NOW), NOW, { task: '  write report ' })
    expect(s).toMatchObject({ status: 'running', endsAt: NOW + 25 * MIN, task: 'write report' })
    expect(remaining(s, NOW + 5 * MIN)).toBe(20 * MIN)
    expect(progress(s, NOW + 5 * MIN)).toBeCloseTo(0.2)
  })

  it('start can override the focus length for one session', () => {
    const s = start(initialState(d, NOW), NOW, { minutes: 50 })
    expect(s).toMatchObject({ endsAt: NOW + 50 * MIN, durationMs: 50 * MIN })
  })

  it('pause freezes the remaining time and resume continues it', () => {
    const running = start(initialState(d, NOW), NOW)
    const paused = pause(running, NOW + 10 * MIN)
    expect(paused).toMatchObject({ status: 'paused', endsAt: null, remainingMs: 15 * MIN })
    expect(remaining(paused, NOW + 60 * MIN)).toBe(15 * MIN)
    const resumed = resume(paused, NOW + 30 * MIN)
    expect(resumed).toMatchObject({ status: 'running', endsAt: NOW + 45 * MIN })
  })

  it('pause and resume are no-ops in the wrong state', () => {
    const idle = initialState(d, NOW)
    expect(pause(idle, NOW)).toBe(idle)
    const running = start(idle, NOW)
    expect(resume(running, NOW)).toBe(running)
  })

  it('a finished focus session counts and leads to a short break', () => {
    const s = start(initialState(d, NOW), NOW, { task: 'x' })
    const end = complete(s, d, NOW + 25 * MIN, false)
    expect(end.finished).toBe('work')
    expect(end.counted).toBe(true)
    expect(end.state).toMatchObject({
      phase: 'shortBreak',
      status: 'idle',
      remainingMs: 5 * MIN,
      completed: 1,
      task: 'x',
      today: { completed: 1, focusMs: 25 * MIN },
    })
  })

  it('every fourth focus session earns a long break, which resets the cycle', () => {
    let s = initialState(d, NOW)
    s = { ...s, completed: 3 }
    s = complete(start(s, NOW), d, NOW + 25 * MIN, false).state
    expect(s).toMatchObject({ phase: 'longBreak', completed: 4, remainingMs: 15 * MIN })
    s = complete(start(s, NOW), d, NOW + 15 * MIN, false).state
    expect(s).toMatchObject({ phase: 'work', completed: 0, remainingMs: 25 * MIN })
  })

  it('autoStart runs the next session right away', () => {
    const s = start(initialState(d, NOW), NOW)
    const end = complete(s, d, NOW + 25 * MIN, true)
    expect(end.state).toMatchObject({
      phase: 'shortBreak',
      status: 'running',
      endsAt: NOW + 30 * MIN,
    })
  })

  it('skip moves on without counting a focus session', () => {
    const s = start(initialState(d, NOW), NOW)
    const end = skip(s, d, NOW + 3 * MIN)
    expect(end.counted).toBe(false)
    expect(end.state).toMatchObject({ phase: 'shortBreak', status: 'idle', completed: 0 })
    expect(end.state.today.completed).toBe(0)
    expect(end.state.today.focusMs).toBe(3 * MIN)
    // Skipping a break goes back to focus.
    expect(skip(end.state, d, NOW).state.phase).toBe('work')
  })

  it('reset returns to an idle focus session but keeps the task and today', () => {
    let s = complete(
      start(initialState(d, NOW), NOW, { task: 't' }),
      d,
      NOW + 25 * MIN,
      false
    ).state
    s = reset(start(s, NOW), d, NOW)
    expect(s).toMatchObject({ phase: 'work', status: 'idle', completed: 0, task: 't' })
    expect(s.today.completed).toBe(1)
  })

  it('rollDay clears totals on a new local day', () => {
    const s = complete(start(initialState(d, NOW), NOW), d, NOW + 25 * MIN, false).state
    const tomorrow = new Date(2026, 10, 16, 8, 0).getTime()
    expect(rollDay(s, NOW).today.completed).toBe(1)
    expect(rollDay(s, tomorrow).today).toEqual({ date: '2026-11-16', completed: 0, focusMs: 0 })
    expect(dayKey(tomorrow)).toBe('2026-11-16')
  })
})
